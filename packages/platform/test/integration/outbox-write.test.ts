import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { newId } from "@nando/kernel";
import { outbox } from "../../src/db/schema/outbox";
import { createTestDatabase } from "../../src/db/testing";
import { appendOutbox, type OutboxEventInput } from "../../src/outbox/write";

function event(overrides: Partial<OutboxEventInput> = {}): OutboxEventInput {
  return {
    eventId: newId(),
    type: "task.completed",
    version: 1,
    aggregateType: "task",
    aggregateId: newId(),
    payload: { title: "Scrivere il test", occurredAt: "2026-11-27T10:00:00.000Z" },
    occurredAt: new Date("2026-11-27T10:00:00.000Z"),
    ...overrides,
  };
}

describe("appendOutbox", () => {
  it("lascia una riga pending quando la transazione committa", async () => {
    const { db, close } = createTestDatabase();
    const input = event();

    try {
      await db.transaction(async (tx) => {
        await appendOutbox(tx, input);
      });

      const rows = await db.select().from(outbox).where(eq(outbox.eventId, input.eventId));

      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe("pending");
      expect(rows[0]?.attempts).toBe(0);
      expect(rows[0]?.publishedAt).toBeNull();
      expect(rows[0]?.type).toBe(input.type);
      expect(rows[0]?.aggregateId).toBe(input.aggregateId);
      expect(rows[0]?.payload).toEqual(input.payload);
    } finally {
      await close();
    }
  });

  it("non lascia righe quando la transazione fallisce", async () => {
    const { db, close } = createTestDatabase();
    const input = event();

    try {
      await expect(
        db.transaction(async (tx) => {
          await appendOutbox(tx, input);
          throw new Error("Errore dopo l'accodamento.");
        }),
      ).rejects.toThrow("Errore dopo l'accodamento.");

      const rows = await db.select().from(outbox);

      expect(rows).toHaveLength(0);
    } finally {
      await close();
    }
  });

  it("rifiuta uno stato fuori dall'elenco", async () => {
    const { db, close } = createTestDatabase();
    const input = event();

    try {
      let failure: unknown;

      try {
        await db.execute(sql`
          insert into "outbox" ("event_id", "type", "version", "aggregate_type", "aggregate_id", "payload", "status", "occurred_at")
          values (${input.eventId}, ${input.type}, ${input.version}, ${input.aggregateType}, ${input.aggregateId}, ${JSON.stringify(input.payload)}::jsonb, 'sconosciuto', ${input.occurredAt.toISOString()})
        `);
      } catch (error) {
        failure = error;
      }

      // Drizzle avvolge l'errore di Postgres: il nome del vincolo sta nella causa.
      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).cause).toBeInstanceOf(Error);
      expect(((failure as Error).cause as Error).message).toMatch(/outbox_status_check/);
    } finally {
      await close();
    }
  });
});
