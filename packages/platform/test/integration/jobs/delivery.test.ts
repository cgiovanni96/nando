import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { newId } from "@nando/kernel";
import { consumerReceipt } from "../../../src/db/schema/consumer-receipt";
import { outbox } from "../../../src/db/schema/outbox";
import { createTestDatabase } from "../../../src/db/testing";
import { deliverEvent, markEventFailed } from "../../../src/jobs/delivery";
import type { EventConsumer, OutboxEnvelope } from "../../../src/jobs/types";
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

function envelope(input: OutboxEventInput): OutboxEnvelope {
  return {
    eventId: input.eventId,
    type: input.type,
    version: input.version,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    payload: input.payload,
    occurredAt: input.occurredAt.toISOString(),
  };
}

describe("deliverEvent", () => {
  it("consegna una volta e scarta il secondo tentativo", async () => {
    const { db, close } = createTestDatabase();
    const logger = silentLogger();
    const delivered = envelope(event());
    let handled = 0;

    const consumer: EventConsumer = {
      name: "audit",
      eventTypes: ["task.completed"],
      handle: async () => {
        handled += 1;
      },
    };

    try {
      await expect(deliverEvent({ db, consumer, event: delivered, logger })).resolves.toBe(
        "handled",
      );
      await expect(deliverEvent({ db, consumer, event: delivered, logger })).resolves.toBe(
        "duplicate",
      );

      expect(handled).toBe(1);

      const receipts = await db.select().from(consumerReceipt);
      expect(receipts).toHaveLength(1);
      expect(receipts[0]?.consumer).toBe("audit");
      expect(receipts[0]?.eventId).toBe(delivered.eventId);
    } finally {
      await close();
    }
  });

  it("non lascia ricevute quando l'handler lancia e ritenta al secondo giro", async () => {
    const { db, close } = createTestDatabase();
    const logger = silentLogger();
    const delivered = envelope(event());
    let attempts = 0;

    const consumer: EventConsumer = {
      name: "audit",
      eventTypes: ["task.completed"],
      handle: async () => {
        attempts += 1;
        throw new Error("handler rotto");
      },
    };

    try {
      await expect(deliverEvent({ db, consumer, event: delivered, logger })).rejects.toThrow(
        "handler rotto",
      );

      expect(await db.select().from(consumerReceipt)).toHaveLength(0);

      await expect(deliverEvent({ db, consumer, event: delivered, logger })).rejects.toThrow(
        "handler rotto",
      );

      expect(attempts).toBe(2);
      expect(await db.select().from(consumerReceipt)).toHaveLength(0);
    } finally {
      await close();
    }
  });
});

describe("markEventFailed", () => {
  it("segna l'evento failed con il messaggio del consumer", async () => {
    const { db, close } = createTestDatabase();
    const input = event();

    try {
      await appendOutbox(db, input);

      await markEventFailed(db, {
        eventId: input.eventId,
        consumer: "audit",
        logger: silentLogger(),
      });

      const [row] = await db.select().from(outbox).where(eq(outbox.eventId, input.eventId));

      expect(row?.status).toBe("failed");
      expect(row?.lastError).toBe("audit: consegna fallita dopo l'ultimo tentativo");
    } finally {
      await close();
    }
  });
});
