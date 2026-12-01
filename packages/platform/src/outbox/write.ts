import type { Database } from "../db/client";
import { outbox } from "../db/schema/outbox";
import type { CommandTransaction } from "../idempotency/run";

export type OutboxEventInput = {
  eventId: string;
  type: string;
  version: number;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
};

/**
 * Accoda un evento nell'outbox. Deve ricevere la transazione del comando:
 * l'aggregato e il suo evento devono committare o fallire insieme. Non apre
 * una transazione propria e non intercetta gli errori.
 */
export async function appendOutbox(
  conn: Database | CommandTransaction,
  event: OutboxEventInput,
): Promise<void> {
  await conn.insert(outbox).values({
    eventId: event.eventId,
    type: event.type,
    version: event.version,
    aggregateType: event.aggregateType,
    aggregateId: event.aggregateId,
    payload: event.payload,
    status: "pending",
    attempts: 0,
    publishedAt: null,
    occurredAt: event.occurredAt,
  });
}
