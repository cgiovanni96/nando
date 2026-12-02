import { notification, scheduledNotification, type NotificationRequestInput } from "@nando/core";
import { newId, type Clock } from "@nando/kernel";
import { createTestDatabase, outbox, TEST_OWNER_ID, type Logger } from "@nando/platform";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  createNotificationDispatchJob,
  createNotificationRetentionJob,
} from "@worker/notification-jobs";
import { createWorkerNotificationModule } from "@worker/notification-module";

const TIME_ZONE = "Europe/Rome";
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** Lunedì 30 novembre 2026, 08:00 UTC. */
const T0 = new Date("2026-11-30T08:00:00.000Z");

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

type MutableClock = Clock & { set: (at: Date) => void };

function mutableClock(at: Date): MutableClock {
  let current = at;

  return {
    now: () => new Date(current),
    set: (next) => {
      current = new Date(next);
    },
  };
}

const handle = createTestDatabase();
const otherHandle = createTestDatabase();
const clock = mutableClock(T0);
const logger = silentLogger();

const notifications = createWorkerNotificationModule({ db: handle.db, clock, timeZone: TIME_ZONE });
const otherDispatcher = createWorkerNotificationModule({
  db: otherHandle.db,
  clock,
  timeZone: TIME_ZONE,
});
const dispatchJob = createNotificationDispatchJob({ notifications, logger });
const retentionJob = createNotificationRetentionJob({ notifications, logger });

function minutes(count: number): Date {
  return new Date(T0.getTime() + count * MINUTE_MS);
}

function requestInput(overrides: Partial<NotificationRequestInput> = {}): NotificationRequestInput {
  const occurrenceId = newId();

  return {
    requestId: newId(),
    recipientId: TEST_OWNER_ID,
    dedupKey: `task:${occurrenceId}:dueSoon`,
    threadKey: `task:${occurrenceId}`,
    source: "tasks",
    entityRef: { type: "task_occurrence", id: occurrenceId },
    trigger: "task.dueSoon",
    triggerAt: minutes(30),
    timeZone: TIME_ZONE,
    title: "Pagare l'affitto",
    body: "Scade alle 09:00.",
    deepLink: "/tasks/0199a4c2-7a10-7000-8000-000000000301",
    priority: "normal",
    ...overrides,
  };
}

async function request(input: NotificationRequestInput) {
  const result = await notifications.ports.requests.request(input);

  if (!result.ok) throw new Error(`Richiesta rifiutata: ${result.error.message}`);
  return result.value;
}

async function notificationRows() {
  return handle.db.select().from(notification);
}

async function scheduledRows() {
  return handle.db.select().from(scheduledNotification);
}

beforeEach(() => {
  clock.set(T0);
});

afterAll(async () => {
  await handle.close();
  await otherHandle.close();
});

describe("NotificationRequest e dispatcher", () => {
  it("due registrazioni con lo stesso requestId danno una sola notifica", async () => {
    const input = requestInput();

    const first = await request(input);
    const replay = await request({ ...input, title: "Titolo diverso" });

    expect(replay.id).toBe(first.id);
    expect(replay.title).toBe("Pagare l'affitto");
    expect(await scheduledRows()).toHaveLength(1);

    clock.set(minutes(30));
    await dispatchJob.run();
    await dispatchJob.run();

    const rows = await notificationRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.requestId).toBe(input.requestId);
  });

  it("un reschedule con la stessa dedupKey aggiorna la pendente", async () => {
    const original = requestInput();
    await request(original);

    const rescheduled = await request({
      ...original,
      requestId: newId(),
      triggerAt: minutes(90),
    });

    const rows = await scheduledRows();
    const pending = rows.filter((row) => row.status === "pending");
    const replaced = rows.find((row) => row.requestId === original.requestId);

    expect(pending).toHaveLength(1);
    expect(pending[0]?.id).toBe(rescheduled.id);
    expect(pending[0]?.triggerAt.getTime()).toBe(minutes(90).getTime());
    expect(replaced?.status).toBe("cancelled");
    expect(replaced?.resolutionReason).toBe("rescheduled");

    // All'orario vecchio non scatta nulla; a quello nuovo una sola notifica.
    clock.set(minutes(30));
    await dispatchJob.run();
    expect(await notificationRows()).toHaveLength(0);

    clock.set(minutes(90));
    await dispatchJob.run();
    const fired = await notificationRows();
    expect(fired).toHaveLength(1);
    expect(fired[0]?.requestId).toBe(rescheduled.requestId);
  });

  it("il supersede lascia un solo segnale per thread", async () => {
    const seriesId = newId();
    const threadKey = `series:${seriesId}:overdue`;

    const older = await request(
      requestInput({
        dedupKey: `task:${newId()}:overdue`,
        threadKey,
        trigger: "task.overdue",
        priority: "high",
        triggerAt: minutes(10),
      }),
    );
    clock.set(minutes(10));
    await dispatchJob.run();

    const newer = await request(
      requestInput({
        dedupKey: `task:${newId()}:overdue`,
        threadKey,
        trigger: "task.overdue",
        priority: "high",
        triggerAt: minutes(20),
      }),
    );
    clock.set(minutes(20));
    await dispatchJob.run();

    const rows = await notificationRows();
    const olderRow = rows.find((row) => row.requestId === older.requestId);
    const newerRow = rows.find((row) => row.requestId === newer.requestId);

    expect(rows).toHaveLength(2);
    expect(olderRow?.resolutionReason).toBe("superseded");
    expect(olderRow?.supersededBy).toBe(newerRow?.id);
    expect(newerRow?.resolvedAt).toBeNull();

    const page = await notifications.queries.listActive({
      recipientId: TEST_OWNER_ID,
      cursor: null,
    });
    expect(page.items.map((item) => item.id)).toEqual([newerRow?.id]);
    expect(page.unreadCount).toBe(1);
  });

  it("nello stesso giro il segnale più recente del thread supera gli altri", async () => {
    const threadKey = `series:${newId()}:overdue`;

    for (const at of [5, 10, 15]) {
      await request(
        requestInput({ dedupKey: `task:${newId()}:overdue`, threadKey, triggerAt: minutes(at) }),
      );
    }

    clock.set(minutes(20));
    await dispatchJob.run();

    const page = await notifications.queries.listActive({
      recipientId: TEST_OWNER_ID,
      cursor: null,
    });
    expect(page.items).toHaveLength(1);
    expect(page.unreadCount).toBe(1);
  });

  it("due dispatcher concorrenti non creano doppioni", async () => {
    const count = 120;

    for (let index = 0; index < count; index += 1) {
      await request(requestInput({ triggerAt: minutes(index % 30) }));
    }

    clock.set(minutes(30));
    const [first, second] = await Promise.all([
      notifications.commands.dispatchDue({ batchSize: 25 }),
      otherDispatcher.commands.dispatchDue({ batchSize: 25 }),
    ]);

    const rows = await notificationRows();
    expect(first.fired + second.fired).toBe(count);
    expect(rows).toHaveLength(count);
    expect(new Set(rows.map((row) => row.requestId)).size).toBe(count);
    expect((await scheduledRows()).every((row) => row.status === "fired")).toBe(true);
  });

  it("una richiesta con triggerAt passato scatta al primo giro", async () => {
    await request(requestInput({ triggerAt: minutes(-60) }));

    await dispatchJob.run();

    expect(await notificationRows()).toHaveLength(1);
  });

  it("resolve per dedupKey cancella la pendente e risolve l'attiva", async () => {
    const fired = requestInput({ triggerAt: minutes(5) });
    await request(fired);
    clock.set(minutes(5));
    await dispatchJob.run();

    const next = await request({ ...fired, requestId: newId(), triggerAt: minutes(60) });

    const result = await notifications.ports.requests.resolve({
      recipientId: TEST_OWNER_ID,
      target: { dedupKey: fired.dedupKey },
      reason: "completed",
    });

    expect(result).toEqual({ ok: true, value: { cancelled: 1, resolved: 1 } });

    const pending = (await scheduledRows()).find((row) => row.id === next.id);
    expect(pending?.status).toBe("cancelled");
    expect(pending?.resolutionReason).toBe("completed");

    const [resolved] = await notificationRows();
    expect(resolved?.resolutionReason).toBe("completed");

    clock.set(minutes(60));
    await dispatchJob.run();
    expect(await notificationRows()).toHaveLength(1);

    const again = await notifications.ports.requests.resolve({
      recipientId: TEST_OWNER_ID,
      target: { dedupKey: fired.dedupKey },
      reason: "completed",
    });
    expect(again).toEqual({ ok: true, value: { cancelled: 0, resolved: 0 } });
  });

  it("resolve per threadKey chiude tutto il thread", async () => {
    const threadKey = `task:${newId()}`;
    await request(requestInput({ dedupKey: `${threadKey}:starts`, threadKey }));
    await request(requestInput({ dedupKey: `${threadKey}:overdue`, threadKey }));

    const result = await notifications.ports.requests.resolve({
      recipientId: TEST_OWNER_ID,
      target: { threadKey },
      reason: "cancelled",
    });

    expect(result).toEqual({ ok: true, value: { cancelled: 2, resolved: 0 } });
  });

  it("rifiuta una richiesta con un deep link esterno", async () => {
    const result = await notifications.ports.requests.request(
      requestInput({ deepLink: "https://example.com" }),
    );

    expect(result.ok).toBe(false);
    expect(await scheduledRows()).toHaveLength(0);
  });

  it("la purge toglie le notifiche e le richieste chiuse oltre i 30 giorni", async () => {
    await request(requestInput({ triggerAt: minutes(1) }));
    const future = await request(requestInput({ triggerAt: new Date(T0.getTime() + 60 * DAY_MS) }));
    clock.set(minutes(1));
    await dispatchJob.run();

    clock.set(new Date(T0.getTime() + 29 * DAY_MS));
    await retentionJob.run();
    expect(await notificationRows()).toHaveLength(1);

    clock.set(new Date(T0.getTime() + 31 * DAY_MS));
    await retentionJob.run();

    expect(await notificationRows()).toHaveLength(0);
    const remaining = await scheduledRows();
    expect(remaining.map((row) => row.id)).toEqual([future.id]);
  });
});

describe("NotificationSettings", () => {
  it("espone i default finché non vengono salvati", async () => {
    const defaults = await notifications.ports.requests.reminderDefaults(TEST_OWNER_ID);

    expect(defaults).toEqual({
      allDayOffsetMinutes: 1440,
      allDayReferenceTime: "08:00",
      timedOffsetMinutes: 30,
    });
  });

  it("cambiare gli offset pubblica un evento; gli stessi valori no", async () => {
    const saved = await notifications.commands.updateSettings({
      userId: TEST_OWNER_ID,
      allDayOffsetMinutes: 720,
      timedOffsetMinutes: 15,
    });

    expect(saved.ok && saved.value.version).toBe(1);

    const unchanged = await notifications.commands.updateSettings({
      userId: TEST_OWNER_ID,
      allDayOffsetMinutes: 720,
      timedOffsetMinutes: 15,
    });
    expect(unchanged.ok && unchanged.value.version).toBe(1);

    const events = (await handle.db.select().from(outbox)).filter(
      (row) => row.type === "NotificationSettingsChanged",
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.aggregateId).toBe(TEST_OWNER_ID);
    expect(events[0]?.payload).toMatchObject({
      userId: TEST_OWNER_ID,
      allDayOffsetMinutes: 720,
      allDayReferenceTime: "08:00",
      timedOffsetMinutes: 15,
      version: 1,
    });

    expect(await notifications.ports.requests.reminderDefaults(TEST_OWNER_ID)).toMatchObject({
      allDayOffsetMinutes: 720,
      timedOffsetMinutes: 15,
    });
  });

  it("rifiuta un offset negativo senza scrivere", async () => {
    const result = await notifications.commands.updateSettings({
      userId: TEST_OWNER_ID,
      allDayOffsetMinutes: -1,
      timedOffsetMinutes: 15,
    });

    expect(result.ok).toBe(false);
    expect(await handle.db.select().from(outbox)).toHaveLength(0);
  });
});
