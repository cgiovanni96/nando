import type { Database } from "../db/client";
import type { CommandTransaction } from "../idempotency/run";
import type { Logger } from "../logging/logger";

/**
 * Forma serializzabile di un evento dell'outbox, quella che viaggia dentro un
 * job pg-boss. `occurredAt` è una stringa ISO per restare JSON-safe.
 */
export type OutboxEnvelope = {
  eventId: string;
  type: string;
  version: number;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  occurredAt: string;
};

/**
 * Consumatore registrato dal composition root. `name` finisce nel nome della
 * coda (`event.<name>`), quindi deve restare stabile tra i deploy.
 */
export type EventConsumer = {
  name: string;
  eventTypes: readonly string[];
  handle: (event: OutboxEnvelope, tx: CommandTransaction) => Promise<void>;
};

/**
 * Job pianificato dal composition root: `name` è anche il nome della coda,
 * `cron` l'orario in cui pg-boss lo invia.
 */
export type ScheduledJob = {
  name: string;
  cron: string;
  run: () => Promise<void>;
};

export type JobRuntimeOptions = {
  databaseUrl: string;
  db: Database;
  logger: Logger;
  consumers: readonly EventConsumer[];
  /** Job pianificati con il loro cron; default nessuno. */
  scheduledJobs?: readonly ScheduledJob[];
  /** Consegne per consumer prima della dead letter; default 5. */
  maxAttempts?: number;
  /** Ritardo iniziale in secondi, con backoff esponenziale; default 30. */
  retryDelaySeconds?: number;
  /** Intervallo del relay in millisecondi; default 2000, 0 disattiva il loop. */
  relayIntervalMs?: number;
  /** Righe di outbox rivendicate per ciclo; default 100. */
  relayBatchSize?: number;
};

export type JobRuntime = {
  relayOnce: () => Promise<number>;
  stop: () => Promise<void>;
};

/** Coda in cui pg-boss sposta i job che hanno esaurito i tentativi. */
export const EVENT_DEAD_LETTER_QUEUE = "event.dead";

/** Coda che esegue la ritenzione giornaliera dell'outbox. */
export const OUTBOX_RETENTION_QUEUE = "outbox.retention";

export function consumerQueue(name: string): string {
  return `event.${name}`;
}

export type DeliveryJob = { consumer: string; event: OutboxEnvelope };
