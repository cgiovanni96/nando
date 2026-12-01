import { and, eq, lt } from "drizzle-orm";

import type { Database } from "../db/client";
import { consumerReceipt } from "../db/schema/consumer-receipt";
import { outbox } from "../db/schema/outbox";

const DAY_MS = 24 * 60 * 60 * 1000;

export const OUTBOX_RETENTION_DAYS = { published: 7, failed: 90, receipts: 30 } as const;

export type OutboxPurgeResult = {
  published: number;
  failed: number;
  receipts: number;
};

/**
 * Cancella le righe più vecchie delle finestre fissate dall'ADR-0011: eventi
 * pubblicati da oltre 7 giorni, eventi falliti da oltre 90 giorni e ricevute
 * dei consumer elaborate da oltre 30 giorni.
 *
 * L'archivio dei job pg-boss non passa da qui: ogni coda lo governa con il
 * proprio `deleteAfterSeconds`. Le righe `pending` e `cancelled` restano
 * sempre, qualunque sia la loro età.
 */
export async function purgeOutbox(db: Database, now: Date): Promise<OutboxPurgeResult> {
  const publishedBefore = new Date(now.getTime() - OUTBOX_RETENTION_DAYS.published * DAY_MS);
  const failedBefore = new Date(now.getTime() - OUTBOX_RETENTION_DAYS.failed * DAY_MS);
  const receiptsBefore = new Date(now.getTime() - OUTBOX_RETENTION_DAYS.receipts * DAY_MS);

  const published = await db
    .delete(outbox)
    .where(and(eq(outbox.status, "published"), lt(outbox.publishedAt, publishedBefore)))
    .returning({ eventId: outbox.eventId });

  const failed = await db
    .delete(outbox)
    .where(and(eq(outbox.status, "failed"), lt(outbox.updatedAt, failedBefore)))
    .returning({ eventId: outbox.eventId });

  const receipts = await db
    .delete(consumerReceipt)
    .where(lt(consumerReceipt.processedAt, receiptsBefore))
    .returning({ eventId: consumerReceipt.eventId });

  return {
    published: published.length,
    failed: failed.length,
    receipts: receipts.length,
  };
}
