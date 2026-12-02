import {
  createTaskNotificationProducer,
  notification,
  scheduledNotification,
  type Task,
} from "@nando/core";
import type { Clock } from "@nando/kernel";
import {
  createTestDatabase,
  deliverEvent,
  outbox,
  TEST_OWNER_ID,
  type Logger,
  type OutboxEnvelope,
} from "@nando/platform";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createTaskNotificationsConsumer } from "@worker/consumers";
import { createWorkerNotificationModule } from "@worker/notification-module";
import { createWorkerTaskModule } from "@worker/task-module";

const TIME_ZONE = "Europe/Rome";
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** Lunedì 30 novembre 2026, 09:00 a Roma. */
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
const clock = mutableClock(T0);
const logger = silentLogger();

const tasks = createWorkerTaskModule({ db: handle.db, clock, timeZone: TIME_ZONE });
const notifications = createWorkerNotificationModule({ db: handle.db, clock, timeZone: TIME_ZONE });
const producer = createTaskNotificationProducer({
  notifications: notifications.ports.requests,
  recipientId: TEST_OWNER_ID,
  clock,
});
const consumer = createTaskNotificationsConsumer(producer);

function minutes(count: number): Date {
  return new Date(T0.getTime() + count * MINUTE_MS);
}

function envelope(row: typeof outbox.$inferSelect): OutboxEnvelope {
  return {
    eventId: row.eventId,
    type: row.type,
    version: row.version,
    aggregateType: row.aggregateType,
    aggregateId: row.aggregateId,
    payload: row.payload,
    occurredAt: row.occurredAt.toISOString(),
  };
}

/**
 * Consegna gli eventi dell'outbox al consumer come farebbe il relay, con la
 * ricevuta per `(consumer, eventId)`: un evento già consegnato non riparte.
 */
async function drain(): Promise<void> {
  const rows = (await handle.db.select().from(outbox)).toSorted(
    (a, b) =>
      a.occurredAt.getTime() - b.occurredAt.getTime() ||
      a.createdAt.getTime() - b.createdAt.getTime(),
  );

  for (const row of rows) {
    if (!consumer.eventTypes.includes(row.type)) continue;
    await deliverEvent({ db: handle.db, consumer, event: envelope(row), logger });
  }
}

async function dispatchAt(at: Date): Promise<void> {
  clock.set(at);
  await notifications.commands.dispatchDue();
}

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: { message: string } }): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

async function createTask(dueAt: Date, recurrenceRule: string | null = null): Promise<Task> {
  return unwrap(
    await tasks.commands.create({
      title: "Pagare l'affitto",
      spaceId: null,
      schedule: { allDay: false, from: null, to: dueAt.toISOString() },
      recurrenceRule,
    }),
  );
}

async function pending(occurrenceId: string) {
  const rows = await handle.db.select().from(scheduledNotification);
  return rows.filter((row) => row.entityId === occurrenceId && row.status === "pending");
}

async function notificationsOf(occurrenceId: string) {
  const rows = await handle.db.select().from(notification);
  return rows.filter((row) => row.entityId === occurrenceId);
}

beforeEach(() => {
  clock.set(T0);
});

afterAll(async () => {
  await handle.close();
});

describe("producer di Tasks verso Notifications", () => {
  it("una nuova occorrenza registra dueSoon e overdue con chiavi e testo", async () => {
    const task = await createTask(minutes(120));
    await drain();

    const rows = await pending(task.occurrenceId);
    const dueSoon = rows.find((row) => row.trigger === "task.dueSoon");
    const overdue = rows.find((row) => row.trigger === "task.overdue");

    expect(rows).toHaveLength(2);
    expect(dueSoon?.triggerAt.toISOString()).toBe(minutes(90).toISOString());
    expect(dueSoon?.threadKey).toBe(`task:${task.occurrenceId}`);
    expect(dueSoon?.deepLink).toBe(`/tasks/${task.id}`);
    expect(dueSoon?.body).toBe("Scade lunedì 30 novembre alle 11:00.");
    expect(overdue?.threadKey).toBe(`series:${task.seriesId}:overdue`);
    expect(overdue?.resolvesThreadKey).toBe(`task:${task.occurrenceId}`);
    expect(overdue?.priority).toBe("high");
  });

  it("completare un'occorrenza risolve la sua notifica", async () => {
    const task = await createTask(minutes(120));
    await drain();
    await dispatchAt(minutes(95));
    expect(await notificationsOf(task.occurrenceId)).toHaveLength(1);

    unwrap(await tasks.commands.complete({ taskId: task.id }));
    await drain();

    const [fired] = await notificationsOf(task.occurrenceId);
    expect(fired?.resolutionReason).toBe("completed");
    expect(await pending(task.occurrenceId)).toHaveLength(0);
  });

  it("spostare la scadenza sposta il triggerAt", async () => {
    const task = await createTask(minutes(120));
    await drain();

    unwrap(
      await tasks.commands.update({
        taskId: task.id,
        expectedVersion: task.version,
        title: task.title,
        spaceId: null,
        schedule: { allDay: false, from: null, to: minutes(300).toISOString() },
      }),
    );
    await drain();

    const dueSoon = (await pending(task.occurrenceId)).find(
      (row) => row.trigger === "task.dueSoon",
    );
    expect(dueSoon?.triggerAt.toISOString()).toBe(minutes(270).toISOString());
  });

  it("un reschedule risolve il promemoria già arrivato e ne programma uno nuovo", async () => {
    const task = await createTask(minutes(120));
    await drain();
    await dispatchAt(minutes(95));

    unwrap(
      await tasks.commands.update({
        taskId: task.id,
        expectedVersion: task.version,
        title: task.title,
        spaceId: null,
        schedule: { allDay: false, from: null, to: minutes(300).toISOString() },
      }),
    );
    await drain();

    const [fired] = await notificationsOf(task.occurrenceId);
    expect(fired?.resolutionReason).toBe("rescheduled");
    expect((await pending(task.occurrenceId)).map((row) => row.trigger).toSorted()).toEqual([
      "task.dueSoon",
      "task.overdue",
    ]);
  });

  it("l'overdue di un'occorrenza risolve il suo dueSoon ancora attivo", async () => {
    const task = await createTask(minutes(120));
    await drain();
    await dispatchAt(minutes(95));
    await dispatchAt(minutes(121));

    const rows = await notificationsOf(task.occurrenceId);
    const dueSoon = rows.find((row) => row.trigger === "task.dueSoon");
    const overdue = rows.find((row) => row.trigger === "task.overdue");

    expect(dueSoon?.resolutionReason).toBe("superseded");
    expect(dueSoon?.supersededBy).toBe(overdue?.id);

    const page = await notifications.queries.listActive({
      recipientId: TEST_OWNER_ID,
      cursor: null,
    });
    expect(page.items.map((item) => item.trigger)).toEqual(["task.overdue"]);
  });

  it("due overdue della stessa serie lasciano un solo segnale non letto", async () => {
    const series = await createTask(minutes(120), "FREQ=DAILY");
    await drain();

    await dispatchAt(minutes(121));
    await dispatchAt(new Date(minutes(121).getTime() + DAY_MS));

    const overdues = (await handle.db.select().from(notification)).filter(
      (row) => row.threadKey === `series:${series.seriesId}:overdue`,
    );
    expect(overdues).toHaveLength(2);

    const page = await notifications.queries.listActive({
      recipientId: TEST_OWNER_ID,
      cursor: null,
    });
    expect(page.items.filter((item) => item.trigger === "task.overdue")).toHaveLength(1);
    expect(page.unreadCount).toBe(1);
  });

  it("none non registra dueSoon e lascia l'overdue", async () => {
    const task = await createTask(minutes(120));
    await drain();

    const updated = unwrap(
      await tasks.commands.setReminder({
        taskId: task.id,
        expectedVersion: task.version,
        reminderMode: "none",
        reminderOffsetMinutes: null,
      }),
    );
    expect(updated.reminderMode).toBe("none");
    await drain();

    expect((await pending(task.occurrenceId)).map((row) => row.trigger)).toEqual(["task.overdue"]);

    const fresh = await createTask(minutes(240));
    unwrap(
      await tasks.commands.setReminder({
        taskId: fresh.id,
        expectedVersion: fresh.version,
        reminderMode: "none",
        reminderOffsetMinutes: null,
      }),
    );
    await drain();
    expect((await pending(fresh.occurrenceId)).map((row) => row.trigger)).toEqual(["task.overdue"]);
  });

  it("un promemoria personalizzato sposta il dueSoon del task", async () => {
    const task = await createTask(minutes(240));
    await drain();

    unwrap(
      await tasks.commands.setReminder({
        taskId: task.id,
        expectedVersion: task.version,
        reminderMode: "custom",
        reminderOffsetMinutes: 0,
      }),
    );
    await drain();

    const dueSoon = (await pending(task.occurrenceId)).find(
      (row) => row.trigger === "task.dueSoon",
    );
    expect(dueSoon?.triggerAt.toISOString()).toBe(minutes(240).toISOString());
  });

  it("cambiare i default riregistra solo le pendenti dei task in default", async () => {
    const byDefault = await createTask(minutes(240));
    const custom = await createTask(minutes(240));
    unwrap(
      await tasks.commands.setReminder({
        taskId: custom.id,
        expectedVersion: custom.version,
        reminderMode: "custom",
        reminderOffsetMinutes: 10,
      }),
    );
    const fired = await createTask(minutes(40));
    await drain();
    await dispatchAt(minutes(12));
    expect(await notificationsOf(fired.occurrenceId)).toHaveLength(1);

    unwrap(
      await notifications.commands.updateSettings({
        userId: TEST_OWNER_ID,
        allDayOffsetMinutes: 1440,
        timedOffsetMinutes: 60,
      }),
    );
    await drain();

    const dueSoonOf = async (occurrenceId: string) =>
      (await pending(occurrenceId)).find((row) => row.trigger === "task.dueSoon");

    expect((await dueSoonOf(byDefault.occurrenceId))?.triggerAt.toISOString()).toBe(
      minutes(180).toISOString(),
    );
    expect((await dueSoonOf(custom.occurrenceId))?.triggerAt.toISOString()).toBe(
      minutes(230).toISOString(),
    );
    // Il promemoria già arrivato non si riprogramma.
    expect(await dueSoonOf(fired.occurrenceId)).toBeUndefined();
  });

  it("un evento consegnato due volte non crea due richieste", async () => {
    const task = await createTask(minutes(120));
    const [event] = (await handle.db.select().from(outbox)).filter(
      (row) => row.type === "TaskOccurrenceScheduled",
    );
    if (!event) throw new Error("Evento assente.");

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await handle.db.transaction((tx) => producer.handle(envelope(event), tx));
    }

    const rows = (await handle.db.select().from(scheduledNotification)).filter(
      (row) => row.entityId === task.occurrenceId,
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.status === "pending")).toBe(true);
  });

  it("una serie rimossa o saltata chiude le sue richieste", async () => {
    const series = await createTask(minutes(120), "FREQ=DAILY");
    await drain();

    unwrap(await tasks.commands.skip({ taskId: series.id, occurrenceId: series.occurrenceId }));
    await drain();

    const skipped = (await handle.db.select().from(scheduledNotification)).filter(
      (row) => row.entityId === series.occurrenceId,
    );
    expect(skipped.every((row) => row.status === "cancelled")).toBe(true);
    expect(skipped.every((row) => row.resolutionReason === "skipped")).toBe(true);
  });

  it("un task nel cestino non ha pendenti né notifiche attive", async () => {
    const task = await createTask(minutes(120));
    await drain();
    await dispatchAt(minutes(95));
    expect(await notificationsOf(task.occurrenceId)).toHaveLength(1);

    unwrap(await tasks.commands.delete({ taskId: task.id }));
    await drain();

    expect(await pending(task.occurrenceId)).toHaveLength(0);
    const [fired] = await notificationsOf(task.occurrenceId);
    expect(fired?.resolutionReason).toBe("cancelled");

    const page = await notifications.queries.listActive({
      recipientId: TEST_OWNER_ID,
      cursor: null,
    });
    expect(page.items.some((item) => item.entityId === task.occurrenceId)).toBe(false);

    // Il dispatcher non fa scattare l'overdue di un task cancellato.
    await dispatchAt(minutes(121));
    expect(await notificationsOf(task.occurrenceId)).toHaveLength(1);
  });

  it("ripristinare il task riregistra le sue richieste", async () => {
    const task = await createTask(minutes(120));
    await drain();

    unwrap(await tasks.commands.delete({ taskId: task.id }));
    await drain();
    expect(await pending(task.occurrenceId)).toHaveLength(0);

    unwrap(await tasks.commands.restore({ taskId: task.id }));
    await drain();

    const rows = await pending(task.occurrenceId);
    expect(rows.map((row) => row.trigger).toSorted()).toEqual(["task.dueSoon", "task.overdue"]);
    expect(rows.find((row) => row.trigger === "task.dueSoon")?.triggerAt.toISOString()).toBe(
      minutes(90).toISOString(),
    );
  });

  it("cambiare il titolo aggiorna solo le richieste pendenti", async () => {
    const task = await createTask(minutes(120));
    await drain();
    await dispatchAt(minutes(95));

    unwrap(
      await tasks.commands.update({
        taskId: task.id,
        expectedVersion: task.version,
        title: "Pagare la bolletta",
        spaceId: null,
        schedule: { allDay: false, from: null, to: minutes(120).toISOString() },
      }),
    );
    await drain();

    const [overdue] = await pending(task.occurrenceId);
    expect(overdue?.trigger).toBe("task.overdue");
    expect(overdue?.title).toContain("Pagare la bolletta");

    // Il promemoria già arrivato tiene il suo testo e non riparte.
    const [fired] = await notificationsOf(task.occurrenceId);
    expect(fired?.title).toContain("Pagare l'affitto");
    expect(fired?.resolvedAt).toBeNull();
  });
});
