import { eq } from "drizzle-orm";

import type { Database } from "../db/client";
import { consumerReceipt } from "../db/schema/consumer-receipt";
import { outbox } from "../db/schema/outbox";
import type { Logger } from "../logging/logger";
import type { EventConsumer, OutboxEnvelope } from "./types";

export type DeliverEventInput = {
  db: Database;
  consumer: EventConsumer;
  event: OutboxEnvelope;
  logger: Logger;
};

/**
 * Consegna un evento a un consumer, deduplicando per `(consumer, eventId)`.
 *
 * La ricevuta viene inserita nella stessa transazione dell'handler: se
 * l'handler lancia, la ricevuta sparisce e pg-boss può ritentare. Un secondo
 * tentativo sullo stesso evento non richiama l'handler.
 */
export async function deliverEvent({
  db,
  consumer,
  event,
  logger,
}: DeliverEventInput): Promise<"handled" | "duplicate"> {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(consumerReceipt)
      .values({ consumer: consumer.name, eventId: event.eventId })
      .onConflictDoNothing()
      .returning({ consumer: consumerReceipt.consumer });

    if (inserted.length === 0) {
      logger.info(
        { consumer: consumer.name, eventId: event.eventId },
        "Evento già consegnato al consumer: consegna saltata.",
      );

      return "duplicate";
    }

    await consumer.handle(event, tx);

    logger.info(
      { consumer: consumer.name, eventId: event.eventId, type: event.type },
      "Evento consegnato al consumer.",
    );

    return "handled";
  });
}

export type MarkEventFailedInput = {
  eventId: string;
  consumer: string;
  logger?: Logger;
};

/**
 * Segna l'evento come `failed` quando il consumer esaurisce i tentativi.
 * Arriva dalla coda di dead letter, quindi è idempotente.
 */
export async function markEventFailed(
  db: Database,
  { eventId, consumer, logger }: MarkEventFailedInput,
): Promise<void> {
  await db
    .update(outbox)
    .set({
      status: "failed",
      lastError: `${consumer}: consegna fallita dopo l'ultimo tentativo`,
      updatedAt: new Date(),
    })
    .where(eq(outbox.eventId, eventId));

  logger?.error({ eventId, consumer }, "Evento spostato in dead letter: nessun tentativo residuo.");
}
