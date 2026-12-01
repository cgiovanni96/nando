import { randomUUID } from "node:crypto";

import {
  appendOutbox,
  consumerQueue,
  consumerReceipt,
  createTestDatabase,
  outbox,
  requireTestDatabaseUrl,
  startJobRuntime,
  type EventConsumer,
  type JobRuntime,
  type Logger,
  type OutboxEnvelope,
  type OutboxEventInput,
} from "@nando/platform";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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

async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  throw new Error(`Condizione non raggiunta entro ${timeoutMs} ms.`);
}

const RUN_ID = randomUUID().replaceAll("-", "").slice(0, 8);

const OK_EVENT_TYPE = "e2e.ok";
const FAIL_EVENT_TYPE = "e2e.fail";

const OK_CONSUMER_NAME = `e2e-ok-${RUN_ID}`;
const FAIL_CONSUMER_NAME = `e2e-fail-${RUN_ID}`;
const OK_QUEUE = consumerQueue(OK_CONSUMER_NAME);

function event(overrides: Partial<OutboxEventInput> = {}): OutboxEventInput {
  return {
    eventId: randomUUID(),
    type: OK_EVENT_TYPE,
    version: 1,
    aggregateType: "task",
    aggregateId: randomUUID(),
    payload: { title: "Scrivere il test", occurredAt: "2026-11-27T10:00:00.000Z" },
    occurredAt: new Date("2026-11-27T10:00:00.000Z"),
    ...overrides,
  };
}

const handled: OutboxEnvelope[] = [];

const okConsumer: EventConsumer = {
  name: OK_CONSUMER_NAME,
  eventTypes: [OK_EVENT_TYPE],
  handle: async (delivered) => {
    handled.push(delivered);
  },
};

const failConsumer: EventConsumer = {
  name: FAIL_CONSUMER_NAME,
  eventTypes: [FAIL_EVENT_TYPE],
  handle: async () => {
    throw new Error("handler sempre in errore");
  },
};

const handle = createTestDatabase();

let runtime: JobRuntime | undefined;

function activeRuntime(): JobRuntime {
  if (runtime === undefined) {
    throw new Error("Runtime dei job non avviato.");
  }

  return runtime;
}

async function completedJobs(queue: string): Promise<number> {
  const rows = await handle.db.execute<{ count: number }>(
    `select count(*)::int as count from pgboss.job where name = '${queue}' and state = 'completed'`,
  );

  return [...rows][0]?.count ?? 0;
}

beforeAll(async () => {
  runtime = await startJobRuntime({
    databaseUrl: requireTestDatabaseUrl(),
    db: handle.db,
    logger: silentLogger(),
    consumers: [okConsumer, failConsumer],
    relayIntervalMs: 0,
    maxAttempts: 2,
    retryDelaySeconds: 1,
  });
});

afterAll(async () => {
  await runtime?.stop();
  await handle.close();
});

describe("runtime dei job end-to-end", () => {
  it("consegna un evento una volta e non lo riesegue al replay", { timeout: 60_000 }, async () => {
    const input = event({ type: OK_EVENT_TYPE });

    await appendOutbox(handle.db, input);

    await expect(activeRuntime().relayOnce()).resolves.toBe(1);
    await waitFor(() => handled.length === 1, 20_000);

    expect(handled[0]?.eventId).toBe(input.eventId);
    expect(handled[0]?.payload).toEqual(input.payload);

    await waitFor(async () => {
      const [row] = await handle.db.select().from(outbox);
      return row?.status === "published";
    }, 20_000);

    await handle.db.execute(
      `update outbox set status = 'pending', published_at = null where event_id = '${input.eventId}'`,
    );

    await expect(activeRuntime().relayOnce()).resolves.toBe(1);
    await waitFor(async () => (await completedJobs(OK_QUEUE)) >= 2, 20_000);

    expect(handled).toHaveLength(1);

    const receipts = await handle.db.select().from(consumerReceipt);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.consumer).toBe(OK_CONSUMER_NAME);
    expect(receipts[0]?.eventId).toBe(input.eventId);
  });

  it(
    "marca failed l'evento quando il consumer esaurisce i tentativi",
    { timeout: 60_000 },
    async () => {
      const input = event({ type: FAIL_EVENT_TYPE });

      await appendOutbox(handle.db, input);

      await expect(activeRuntime().relayOnce()).resolves.toBe(1);

      await waitFor(async () => {
        const [row] = await handle.db.select().from(outbox);
        return row?.status === "failed";
      }, 45_000);

      const [row] = await handle.db.select().from(outbox);
      expect(row?.lastError).toContain(FAIL_CONSUMER_NAME);
    },
  );
});
