import { describe, expect, it } from "vitest";

import { newId } from "@nando/kernel";
import type { Database } from "../../../src/db/client";
import { consumerReceipt } from "../../../src/db/schema/consumer-receipt";
import { outbox } from "../../../src/db/schema/outbox";
import { createTestDatabase } from "../../../src/db/testing";
import { purgeOutbox } from "../../../src/retention/outbox-retention";

const NOW = new Date("2026-11-27T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

async function insertOutbox(
  db: Database,
  overrides: Partial<typeof outbox.$inferInsert> = {},
): Promise<string> {
  const eventId = overrides.eventId ?? newId();

  await db.insert(outbox).values({
    eventId,
    type: "task.completed",
    version: 1,
    aggregateType: "task",
    aggregateId: newId(),
    payload: { title: "Evento di prova", occurredAt: NOW.toISOString() },
    status: "pending",
    occurredAt: NOW,
    ...overrides,
  });

  return eventId;
}

async function insertReceipt(
  db: Database,
  overrides: Partial<typeof consumerReceipt.$inferInsert> = {},
): Promise<string> {
  const eventId = overrides.eventId ?? newId();

  await db.insert(consumerReceipt).values({
    consumer: "read-model",
    eventId,
    processedAt: NOW,
    ...overrides,
  });

  return eventId;
}

async function selectOutboxIds(db: Database): Promise<string[]> {
  const rows = await db.select({ eventId: outbox.eventId }).from(outbox);

  return rows.map((row) => row.eventId);
}

async function selectReceiptIds(db: Database): Promise<string[]> {
  const rows = await db.select({ eventId: consumerReceipt.eventId }).from(consumerReceipt);

  return rows.map((row) => row.eventId);
}

describe("purgeOutbox", () => {
  it("elimina gli eventi pubblicati da più di 7 giorni e conserva i più recenti", async () => {
    const { db, close } = createTestDatabase();

    try {
      const scaduto = await insertOutbox(db, {
        status: "published",
        publishedAt: daysAgo(8),
      });
      const recente = await insertOutbox(db, {
        status: "published",
        publishedAt: daysAgo(6),
      });

      const result = await purgeOutbox(db, NOW);

      expect(result.published).toBe(1);

      const ids = await selectOutboxIds(db);
      expect(ids).not.toContain(scaduto);
      expect(ids).toContain(recente);
    } finally {
      await close();
    }
  });

  it("elimina gli eventi falliti da più di 90 giorni e conserva i più recenti", async () => {
    const { db, close } = createTestDatabase();

    try {
      const scaduto = await insertOutbox(db, {
        status: "failed",
        updatedAt: daysAgo(91),
      });
      const recente = await insertOutbox(db, {
        status: "failed",
        updatedAt: daysAgo(89),
      });

      const result = await purgeOutbox(db, NOW);

      expect(result.failed).toBe(1);

      const ids = await selectOutboxIds(db);
      expect(ids).not.toContain(scaduto);
      expect(ids).toContain(recente);
    } finally {
      await close();
    }
  });

  it("non elimina mai gli eventi pending e cancelled, qualunque sia la loro età", async () => {
    const { db, close } = createTestDatabase();

    try {
      const pending = await insertOutbox(db, {
        status: "pending",
        occurredAt: daysAgo(200),
        updatedAt: daysAgo(200),
      });
      const cancelled = await insertOutbox(db, {
        status: "cancelled",
        occurredAt: daysAgo(200),
        updatedAt: daysAgo(200),
      });

      const result = await purgeOutbox(db, NOW);

      expect(result).toEqual({ published: 0, failed: 0, receipts: 0 });

      const ids = await selectOutboxIds(db);
      expect(ids).toContain(pending);
      expect(ids).toContain(cancelled);
    } finally {
      await close();
    }
  });

  it("elimina le ricevute elaborate da più di 30 giorni e conserva le più recenti", async () => {
    const { db, close } = createTestDatabase();

    try {
      const scaduta = await insertReceipt(db, { processedAt: daysAgo(31) });
      const recente = await insertReceipt(db, {
        consumer: "notifications",
        processedAt: daysAgo(29),
      });

      const result = await purgeOutbox(db, NOW);

      expect(result.receipts).toBe(1);

      const ids = await selectReceiptIds(db);
      expect(ids).not.toContain(scaduta);
      expect(ids).toContain(recente);
    } finally {
      await close();
    }
  });

  it("restituisce il numero di righe eliminate per ciascuna finestra", async () => {
    const { db, close } = createTestDatabase();

    try {
      await insertOutbox(db, { status: "published", publishedAt: daysAgo(8) });
      await insertOutbox(db, { status: "published", publishedAt: daysAgo(9) });
      await insertOutbox(db, { status: "published", publishedAt: daysAgo(6) });
      await insertOutbox(db, { status: "failed", updatedAt: daysAgo(91) });
      await insertOutbox(db, { status: "failed", updatedAt: daysAgo(89) });
      await insertReceipt(db, { processedAt: daysAgo(31) });
      await insertReceipt(db, {
        consumer: "notifications",
        processedAt: daysAgo(40),
      });
      await insertReceipt(db, { consumer: "search", processedAt: daysAgo(29) });

      const result = await purgeOutbox(db, NOW);

      expect(result).toEqual({ published: 2, failed: 1, receipts: 2 });
    } finally {
      await close();
    }
  });
});
