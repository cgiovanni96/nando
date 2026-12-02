import { taskOccurrence, type Task } from "@nando/core";
import type { Clock } from "@nando/kernel";
import { createTestDatabase, outbox, type Logger } from "@nando/platform";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createSeriesWindowJob } from "@worker/series-window";
import { createWorkerTaskModule } from "@worker/task-module";

const TIME_ZONE = "Europe/Rome";

const DAY_MS = 86_400_000;

/** Lunedì 30 novembre 2026, 10:00 a Roma: l'ancora di una serie settimanale. */
const T0 = new Date("2026-11-30T09:00:00.000Z");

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

/** Orologio di test: il job legge `now`, il test lo sposta. */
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
const logger = silentLogger();
const clock = mutableClock(T0);

const tasks = createWorkerTaskModule({ db: handle.db, clock, timeZone: TIME_ZONE });
const job = createSeriesWindowJob({ tasks, logger });

function days(count: number): Date {
  return new Date(T0.getTime() + count * DAY_MS);
}

async function createSeries(input: {
  title: string;
  recurrenceRule: string;
  at?: Date;
}): Promise<Task> {
  const result = await tasks.commands.create({
    title: input.title,
    spaceId: null,
    schedule: { allDay: false, from: null, to: (input.at ?? T0).toISOString() },
    recurrenceRule: input.recurrenceRule,
  });

  if (!result.ok) throw new Error(`Creazione della serie fallita: ${result.error.message}`);

  return result.value;
}

async function occurrenceRows(taskId: string) {
  const rows = await handle.db.select().from(taskOccurrence);

  return rows.filter((row) => row.taskId === taskId);
}

async function scheduledEvents(taskId: string) {
  const rows = await handle.db.select().from(outbox);

  return rows.filter((row) => row.aggregateId === taskId && row.type === "TaskOccurrenceScheduled");
}

beforeEach(() => {
  clock.set(T0);
});

afterAll(async () => {
  await handle.close();
});

describe("job della finestra delle serie", () => {
  it("estende la finestra di una serie settimanale senza fine", async () => {
    const series = await createSeries({
      title: "Revisione settimanale",
      recurrenceRule: "FREQ=WEEKLY;BYDAY=MO",
    });

    const created = await occurrenceRows(series.id);
    expect(created).toHaveLength(5);

    clock.set(days(7));
    await job.run();

    const extended = await occurrenceRows(series.id);
    const createdIds = new Set(created.map((row) => row.id));
    const added = extended.filter((row) => !createdIds.has(row.id));

    // La finestra passa da T0 + 30 a T0 + 37 giorni: entra il lunedì di cinque
    // settimane dopo l'ancora.
    expect(added).toHaveLength(1);
    expect(added[0]?.recurrenceAt?.getTime()).toBe(days(35).getTime());
    expect(added[0]?.recurrenceAt?.getTime()).toBeGreaterThan(days(30).getTime());
    expect(added[0]?.recurrenceAt?.getTime()).toBeLessThanOrEqual(days(37).getTime());

    const events = await scheduledEvents(series.id);
    expect(events).toHaveLength(extended.length);

    const addedIds = new Set(added.map((row) => row.id));
    const addedEvents = events.filter((row) => addedIds.has(String(row.payload.occurrenceId)));
    expect(addedEvents).toHaveLength(added.length);
  });

  it("una seconda esecuzione non crea né occorrenze né eventi", async () => {
    const series = await createSeries({
      title: "Revisione settimanale",
      recurrenceRule: "FREQ=WEEKLY;BYDAY=MO",
    });

    clock.set(days(7));
    await job.run();

    const occurrencesBefore = await occurrenceRows(series.id);
    const eventsBefore = await scheduledEvents(series.id);

    await job.run();

    expect(await occurrenceRows(series.id)).toHaveLength(occurrencesBefore.length);
    expect(await scheduledEvents(series.id)).toHaveLength(eventsBefore.length);
  });

  it("una serie con COUNT finisce da sola e il job non la tocca", async () => {
    const series = await createSeries({
      title: "Tre giorni di fila",
      recurrenceRule: "FREQ=DAILY;COUNT=3",
    });

    expect(await occurrenceRows(series.id)).toHaveLength(3);

    const before = await tasks.queries.get(series.id);
    expect(before?.endedAt).not.toBeNull();

    clock.set(days(7));
    await job.run();

    expect(await occurrenceRows(series.id)).toHaveLength(3);

    const after = await tasks.queries.get(series.id);
    expect(after?.endedAt).toEqual(before?.endedAt);
  });

  it("una serie cancellata non riceve nuove occorrenze", async () => {
    const series = await createSeries({
      title: "Serie cancellata",
      recurrenceRule: "FREQ=WEEKLY;BYDAY=MO",
    });

    const removed = await tasks.commands.delete({ taskId: series.id });
    expect(removed.ok).toBe(true);

    const deleted = await occurrenceRows(series.id);

    clock.set(days(7));
    await job.run();

    expect(await occurrenceRows(series.id)).toHaveLength(deleted.length);
  });
});
