import { PgBoss } from "pg-boss";

import { purgeOutbox } from "../retention/outbox-retention";
import { deliverEvent, markEventFailed } from "./delivery";
import { relayPending } from "./relay";
import {
  consumerQueue,
  EVENT_DEAD_LETTER_QUEUE,
  OUTBOX_RETENTION_QUEUE,
  type DeliveryJob,
  type JobRuntime,
  type JobRuntimeOptions,
} from "./types";

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_RETRY_DELAY_SECONDS = 30;
const DEFAULT_RELAY_INTERVAL_MS = 2000;
const DEFAULT_RELAY_BATCH_SIZE = 100;

const DAY_SECONDS = 24 * 60 * 60;
const DEAD_LETTER_RETENTION_SECONDS = 90 * DAY_SECONDS;
const CONSUMER_RETENTION_SECONDS = 30 * DAY_SECONDS;

const RETENTION_CRON = "15 3 * * *";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Avvia il runtime dei job: relay dell'outbox, consegna ai consumer, dead
 * letter, job pianificati e ritenzione giornaliera. È l'unico punto del package
 * che conosce pg-boss; i singoli passi restano funzioni pure testabili senza
 * coda.
 */
export async function startJobRuntime(options: JobRuntimeOptions): Promise<JobRuntime> {
  const { databaseUrl, db, logger, consumers, scheduledJobs = [] } = options;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const retryDelaySeconds = options.retryDelaySeconds ?? DEFAULT_RETRY_DELAY_SECONDS;
  const relayIntervalMs = options.relayIntervalMs ?? DEFAULT_RELAY_INTERVAL_MS;
  const relayBatchSize = options.relayBatchSize ?? DEFAULT_RELAY_BATCH_SIZE;

  const boss = new PgBoss({ connectionString: databaseUrl, schema: "pgboss" });

  boss.on("error", (error) => {
    logger.error({ error: errorMessage(error) }, "Errore di pg-boss.");
  });

  await boss.start();

  await boss.createQueue(EVENT_DEAD_LETTER_QUEUE, {
    deleteAfterSeconds: DEAD_LETTER_RETENTION_SECONDS,
  });

  for (const consumer of consumers) {
    await boss.createQueue(consumerQueue(consumer.name), {
      retryLimit: maxAttempts - 1,
      retryDelay: retryDelaySeconds,
      retryBackoff: true,
      deadLetter: EVENT_DEAD_LETTER_QUEUE,
      deleteAfterSeconds: CONSUMER_RETENTION_SECONDS,
    });
  }

  await boss.work<DeliveryJob>(EVENT_DEAD_LETTER_QUEUE, async (jobs) => {
    for (const job of jobs) {
      await markEventFailed(db, {
        eventId: job.data.event.eventId,
        consumer: job.data.consumer,
        logger,
      });
    }
  });

  for (const consumer of consumers) {
    await boss.work<DeliveryJob>(consumerQueue(consumer.name), async (jobs) => {
      for (const job of jobs) {
        await deliverEvent({ db, consumer, event: job.data.event, logger });
      }
    });
  }

  // Un job pianificato è una coda con il suo cron: `run` è l'unico codice di
  // dominio che gira qui, e un errore fa fallire il job così pg-boss lo
  // riprova. Il log italiano lascia traccia prima del rilancio.
  for (const job of scheduledJobs) {
    await boss.createQueue(job.name, {
      retryLimit: maxAttempts - 1,
      retryDelay: retryDelaySeconds,
      retryBackoff: true,
      deleteAfterSeconds: CONSUMER_RETENTION_SECONDS,
    });
    await boss.schedule(job.name, job.cron);

    await boss.work(job.name, async () => {
      try {
        await job.run();
      } catch (error) {
        logger.error(
          { job: job.name, error: errorMessage(error) },
          "Job pianificato fallito: pg-boss lo riproverà.",
        );
        throw error;
      }
    });
  }

  await boss.createQueue(OUTBOX_RETENTION_QUEUE);
  await boss.schedule(OUTBOX_RETENTION_QUEUE, RETENTION_CRON);
  await boss.work(OUTBOX_RETENTION_QUEUE, async () => {
    const result = await purgeOutbox(db, new Date());

    logger.info(
      { published: result.published, failed: result.failed, receipts: result.receipts },
      "Ritenzione dell'outbox completata.",
    );
  });

  const publish = async (queue: string, job: DeliveryJob): Promise<void> => {
    const id = await boss.send(queue, job);

    if (id === null) {
      throw new Error(`Invio del job alla coda ${queue} non riuscito.`);
    }
  };

  const relayOnce = (): Promise<number> =>
    relayPending({ db, consumers, publish, batchSize: relayBatchSize, logger });

  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void> | undefined;
  let stopped = false;

  const runRelay = async (): Promise<void> => {
    try {
      const published = await relayOnce();

      // Una riga per ciclo utile: sullo staging mostra che il relay gira senza
      // riempire il log quando l'outbox è vuota.
      if (published > 0) {
        logger.info({ published }, "Eventi dell'outbox pubblicati.");
      }
    } catch (error) {
      logger.error(
        { error: errorMessage(error) },
        "Relay dell'outbox fallito: riprovo al prossimo ciclo.",
      );
    }
  };

  const scheduleNext = (): void => {
    if (stopped) return;

    timer = setTimeout(() => {
      if (stopped) return;

      inFlight = runRelay().finally(() => {
        inFlight = undefined;
        scheduleNext();
      });
    }, relayIntervalMs);
  };

  if (relayIntervalMs > 0) {
    scheduleNext();
  }

  let stopping: Promise<void> | undefined;

  const stop = (): Promise<void> => {
    if (stopping !== undefined) {
      return stopping;
    }

    const pending = (async () => {
      stopped = true;

      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }

      if (inFlight !== undefined) {
        await inFlight;
      }

      await boss.stop({ graceful: true, timeout: 10_000 });
    })();

    stopping = pending;

    return pending;
  };

  return { relayOnce, stop };
}
