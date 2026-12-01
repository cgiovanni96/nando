import { asc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { newId } from "@nando/kernel";
import { outbox } from "../../../src/db/schema/outbox";
import { createTestDatabase } from "../../../src/db/testing";
import { relayPending } from "../../../src/jobs/relay";
import type { DeliveryJob, EventConsumer } from "../../../src/jobs/types";
import type { Logger } from "../../../src/logging/logger";
import { appendOutbox, type OutboxEventInput } from "../../../src/outbox/write";

function silentLogger(): Logger {
  const logger: Logger = {
    fatal: () => undefined,
    error: () => undefined,
    warn: () => undefined,
    info: () => undefined,
    debug: () => undefined,
    child: () => logger,
  };

  return logger;
}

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

const consumers: readonly EventConsumer[] = [
  { name: "audit", eventTypes: ["task.completed"], handle: async () => undefined },
  {
    name: "notify",
    eventTypes: ["task.completed", "task.archived"],
    handle: async () => undefined,
  },
  { name: "billing", eventTypes: ["task.archived"], handle: async () => undefined },
];

describe("relayPending", () => {
  it("pubblica verso ogni consumer sottoscritto e marca la riga published", async () => {
    const { db, close } = createTestDatabase();
    const input = event();
    const calls: { queue: string; job: DeliveryJob }[] = [];

    try {
      await appendOutbox(db, input);

      const published = await relayPending({
        db,
        consumers,
        publish: async (queue, job) => {
          calls.push({ queue, job });
        },
        batchSize: 10,
        logger: silentLogger(),
      });

      expect(published).toBe(1);
      expect(calls.map((call) => call.queue)).toEqual(["event.audit", "event.notify"]);
      expect(calls.map((call) => call.job.consumer)).toEqual(["audit", "notify"]);
      expect(calls[0]?.job.event).toEqual({
        eventId: input.eventId,
        type: input.type,
        version: input.version,
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        payload: input.payload,
        occurredAt: input.occurredAt.toISOString(),
      });

      const [row] = await db.select().from(outbox).where(eq(outbox.eventId, input.eventId));

      expect(row?.status).toBe("published");
      expect(row?.attempts).toBe(1);
      expect(row?.publishedAt).not.toBeNull();
    } finally {
      await close();
    }
  });

  it("salta le righe già pubblicate", async () => {
    const { db, close } = createTestDatabase();
    const input = event();
    const calls: string[] = [];

    try {
      await appendOutbox(db, input);

      const publish = async (queue: string): Promise<void> => {
        calls.push(queue);
      };

      const first = await relayPending({
        db,
        consumers,
        publish,
        batchSize: 10,
        logger: silentLogger(),
      });

      const second = await relayPending({
        db,
        consumers,
        publish,
        batchSize: 10,
        logger: silentLogger(),
      });

      expect(first).toBe(1);
      expect(second).toBe(0);
      expect(calls).toEqual(["event.audit", "event.notify"]);
    } finally {
      await close();
    }
  });

  it("rispetta batchSize", async () => {
    const { db, close } = createTestDatabase();
    const events = [
      event({ occurredAt: new Date("2026-11-27T10:00:00.000Z") }),
      event({ occurredAt: new Date("2026-11-27T11:00:00.000Z") }),
      event({ occurredAt: new Date("2026-11-27T12:00:00.000Z") }),
    ];

    try {
      for (const input of events) {
        await appendOutbox(db, input);
      }

      const published = await relayPending({
        db,
        consumers,
        publish: async () => undefined,
        batchSize: 2,
        logger: silentLogger(),
      });

      expect(published).toBe(2);

      const rows = await db.select().from(outbox).orderBy(asc(outbox.occurredAt));
      expect(rows.map((row) => row.status)).toEqual(["published", "published", "pending"]);
    } finally {
      await close();
    }
  });

  it("marca published una riga senza consumer sottoscritti", async () => {
    const { db, close } = createTestDatabase();
    const input = event({ type: "task.unknown" });

    try {
      await appendOutbox(db, input);

      const published = await relayPending({
        db,
        consumers,
        publish: async () => {
          throw new Error("nessun consumer deve ricevere l'evento");
        },
        batchSize: 10,
        logger: silentLogger(),
      });

      expect(published).toBe(1);

      const [row] = await db.select().from(outbox).where(eq(outbox.eventId, input.eventId));
      expect(row?.status).toBe("published");
      expect(row?.attempts).toBe(1);
    } finally {
      await close();
    }
  });

  it("lascia pending la riga se publish lancia e continua con le altre", async () => {
    const { db, close } = createTestDatabase();
    const failing = event({ occurredAt: new Date("2026-11-27T10:00:00.000Z") });
    const succeeding = event({ occurredAt: new Date("2026-11-27T11:00:00.000Z") });

    try {
      await appendOutbox(db, failing);
      await appendOutbox(db, succeeding);

      const published = await relayPending({
        db,
        consumers,
        publish: async (_queue, job) => {
          if (job.event.eventId === failing.eventId) {
            throw new Error("coda non disponibile");
          }
        },
        batchSize: 10,
        logger: silentLogger(),
      });

      expect(published).toBe(1);

      const [failedRow] = await db.select().from(outbox).where(eq(outbox.eventId, failing.eventId));
      expect(failedRow?.status).toBe("pending");
      expect(failedRow?.attempts).toBe(1);
      expect(failedRow?.lastError).toBe("coda non disponibile");
      expect(failedRow?.publishedAt).toBeNull();

      const [publishedRow] = await db
        .select()
        .from(outbox)
        .where(eq(outbox.eventId, succeeding.eventId));
      expect(publishedRow?.status).toBe("published");
    } finally {
      await close();
    }
  });
});
