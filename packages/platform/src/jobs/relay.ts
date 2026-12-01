import { asc, eq } from "drizzle-orm";

import type { Database } from "../db/client";
import { outbox } from "../db/schema/outbox";
import type { Logger } from "../logging/logger";
import { consumerQueue, type DeliveryJob, type EventConsumer, type OutboxEnvelope } from "./types";

export type RelayPendingInput = {
  db: Database;
  consumers: readonly EventConsumer[];
  publish: (queue: string, job: DeliveryJob) => Promise<void>;
  batchSize: number;
  logger: Logger;
};

/**
 * Rivendica un lotto di righe `pending` e pubblica un job per ogni consumer
 * sottoscritto al tipo dell'evento.
 *
 * La selezione usa `FOR UPDATE SKIP LOCKED` dentro la stessa transazione degli
 * aggiornamenti, così due worker non relayano la stessa riga. La semantica è
 * at-least-once: una pubblicazione fallita lascia la riga `pending` e il
 * prossimo ciclo la ritenta.
 */
export async function relayPending({
  db,
  consumers,
  publish,
  batchSize,
  logger,
}: RelayPendingInput): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(outbox)
      .where(eq(outbox.status, "pending"))
      .orderBy(asc(outbox.occurredAt))
      .limit(batchSize)
      .for("update", { skipLocked: true });

    let published = 0;

    for (const row of rows) {
      const envelope: OutboxEnvelope = {
        eventId: row.eventId,
        type: row.type,
        version: row.version,
        aggregateType: row.aggregateType,
        aggregateId: row.aggregateId,
        payload: row.payload,
        occurredAt: row.occurredAt.toISOString(),
      };

      const subscribers = consumers.filter((consumer) => consumer.eventTypes.includes(row.type));

      try {
        for (const consumer of subscribers) {
          await publish(consumerQueue(consumer.name), { consumer: consumer.name, event: envelope });
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        logger.warn(
          { eventId: row.eventId, type: row.type, error: message },
          "Pubblicazione dell'evento fallita: la riga resta pending per il prossimo ciclo.",
        );

        await tx
          .update(outbox)
          .set({
            attempts: row.attempts + 1,
            lastError: message,
            updatedAt: new Date(),
          })
          .where(eq(outbox.eventId, row.eventId));

        continue;
      }

      await tx
        .update(outbox)
        .set({
          status: "published",
          publishedAt: new Date(),
          attempts: row.attempts + 1,
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(outbox.eventId, row.eventId));

      published += 1;
    }

    return published;
  });
}
