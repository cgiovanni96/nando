import {
  createTaskModule,
  task as taskTable,
  taskOccurrence,
  type RescheduleScope,
  type Task,
} from "@nando/core";
import { newId, type Clock } from "@nando/kernel";
import { outbox } from "@nando/platform";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createTaskEventOutbox } from "@api/http/app";
import { errorEnvelopeSchema } from "@api/http/envelope";
import {
  createTaskRequestFactory,
  rescheduleTaskRequestFactory,
  taskResponseSchema,
} from "@api/http/tasks/contract";
import { handle, post } from "./helpers";

afterAll(async () => {
  await handle.close();
});

const ROME = "Europe/Rome";
const DAY_MS = 86_400_000;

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

/** Lunedì 30 novembre 2026, 09:00 UTC: le 10:00 a Roma. */
const MONDAY = "2026-11-30";
const clock = mutableClock(new Date("2026-11-30T08:00:00.000Z"));

const tasks = createTaskModule({
  db: handle.db,
  clock,
  ids: newId,
  spacePort: { get: async () => null },
  defaultTimeZone: ROME,
  outbox: createTaskEventOutbox(),
});

/** Istante a Roma di un giorno e di un'ora locali, in inverno (UTC+1). */
function rome(date: string, hour: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + (hour - 1) * 3_600_000).toISOString();
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function localDate(instant: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ROME }).format(instant);
}

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: { message: string } }): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

async function createSeries(rule = "FREQ=WEEKLY;BYDAY=MO,WE,FR"): Promise<Task> {
  return unwrap(
    await tasks.commands.create({
      title: "Palestra",
      spaceId: null,
      schedule: { allDay: false, from: rome(MONDAY, 10), to: rome(MONDAY, 11) },
      recurrenceRule: rule,
    }),
  );
}

async function rows(taskId: string) {
  const all = await handle.db
    .select()
    .from(taskOccurrence)
    .where(eq(taskOccurrence.taskId, taskId));
  return all.toSorted(
    (a, b) => (a.recurrenceAt?.getTime() ?? 0) - (b.recurrenceAt?.getTime() ?? 0),
  );
}

async function occurrenceOn(taskId: string, date: string) {
  const found = (await rows(taskId)).find(
    (row) => row.startAt !== null && localDate(row.startAt) === date,
  );
  if (!found) throw new Error(`Nessuna occorrenza il ${date}`);
  return found;
}

async function version(taskId: string): Promise<number> {
  const [row] = await handle.db.select().from(taskTable).where(eq(taskTable.id, taskId));
  return row?.version ?? 0;
}

async function reschedule(input: {
  taskId: string;
  occurrenceId: string;
  scope: RescheduleScope;
  date: string;
  hour: number;
  recurrenceRule?: string;
}) {
  return tasks.commands.reschedule({
    taskId: input.taskId,
    occurrenceId: input.occurrenceId,
    expectedVersion: await version(input.taskId),
    scope: input.scope,
    schedule: {
      allDay: false,
      from: rome(input.date, input.hour),
      to: rome(input.date, input.hour + 1),
    },
    recurrenceRule: input.recurrenceRule ?? null,
  });
}

async function eventsOf(type: string) {
  return (await handle.db.select().from(outbox)).filter((row) => row.type === type);
}

beforeEach(() => {
  clock.set(new Date("2026-11-30T08:00:00.000Z"));
});

describe("scope di modifica di una serie", () => {
  it("«Solo questa» sposta un'occorrenza e la rende un'Exception", async () => {
    const series = await createSeries();
    const wednesday = await occurrenceOn(series.id, "2026-12-09");

    const moved = unwrap(
      await reschedule({
        taskId: series.id,
        occurrenceId: wednesday.id,
        scope: "occurrence",
        date: "2026-12-09",
        hour: 15,
      }),
    );

    const row = await occurrenceOn(series.id, "2026-12-09");
    expect(moved.occurrenceId).toBe(wednesday.id);
    expect(row.isException).toBe(true);
    expect(row.startAt?.toISOString()).toBe(rome("2026-12-09", 15));
    expect(row.recurrenceAt?.toISOString()).toBe(wednesday.recurrenceAt?.toISOString());
    expect(await eventsOf("TaskOccurrenceRescheduled")).toHaveLength(1);
  });

  it("una modifica della serie non cambia un'Exception né un'occorrenza completata", async () => {
    const series = await createSeries();
    const monday = await occurrenceOn(series.id, MONDAY);
    unwrap(await tasks.commands.complete({ taskId: series.id, occurrenceId: monday.id }));
    const wednesday = await occurrenceOn(series.id, "2026-12-09");
    unwrap(
      await reschedule({
        taskId: series.id,
        occurrenceId: wednesday.id,
        scope: "occurrence",
        date: "2026-12-09",
        hour: 15,
      }),
    );

    clock.set(new Date("2026-12-01T08:00:00.000Z"));
    const friday = await occurrenceOn(series.id, "2026-12-04");
    unwrap(
      await reschedule({
        taskId: series.id,
        occurrenceId: friday.id,
        scope: "series",
        date: "2026-12-04",
        hour: 18,
      }),
    );

    const after = await rows(series.id);
    const completed = after.find((row) => row.id === monday.id);
    const exception = after.find((row) => row.id === wednesday.id);

    expect(completed?.startAt?.toISOString()).toBe(rome(MONDAY, 10));
    expect(completed?.status).toBe("completed");
    expect(exception?.startAt?.toISOString()).toBe(rome("2026-12-09", 15));

    const future = after.filter(
      (row) =>
        row.id !== wednesday.id && (row.recurrenceAt?.getTime() ?? 0) > clock.now().getTime(),
    );
    expect(future.length).toBeGreaterThan(0);
    expect(future.every((row) => row.startAt && localTime(row.startAt) === "18:00")).toBe(true);

    // L'occorrenza modificata conserva la sua identità.
    expect(after.some((row) => row.id === friday.id)).toBe(true);
  });

  it("«Tutta la serie» su lun/mer/ven, spostando il mercoledì a giovedì, dà lun/gio/ven", async () => {
    const series = await createSeries();
    clock.set(new Date("2026-12-01T08:00:00.000Z"));
    const wednesday = await occurrenceOn(series.id, "2026-12-02");
    const exception = await occurrenceOn(series.id, "2026-12-09");
    unwrap(
      await reschedule({
        taskId: series.id,
        occurrenceId: exception.id,
        scope: "occurrence",
        date: "2026-12-09",
        hour: 15,
      }),
    );

    const moved = unwrap(
      await reschedule({
        taskId: series.id,
        occurrenceId: wednesday.id,
        scope: "series",
        date: "2026-12-03",
        hour: 10,
      }),
    );

    expect(moved.recurrenceRule).toBe("FREQ=WEEKLY;BYDAY=MO,TH,FR");
    expect(moved.occurrenceId).toBe(wednesday.id);

    const future = (await rows(series.id)).filter(
      (row) => (row.recurrenceAt?.getTime() ?? 0) > clock.now().getTime(),
    );
    const weekdays = future
      .filter((row) => row.id !== exception.id && row.startAt)
      .map((row) => new Date(`${localDate(row.startAt as Date)}T00:00:00Z`).getUTCDay());

    expect(weekdays.every((day) => day === 1 || day === 4 || day === 5)).toBe(true);
    expect(weekdays).toContain(4);
    expect(future.some((row) => row.id === exception.id)).toBe(true);
    expect((await eventsOf("TaskOccurrenceRemoved")).length).toBeGreaterThan(0);
  });

  it("la rigenerazione non crea duplicati, nemmeno con il job della finestra", async () => {
    const series = await createSeries();
    clock.set(new Date("2026-12-01T08:00:00.000Z"));
    const friday = await occurrenceOn(series.id, "2026-12-04");

    for (let attempt = 0; attempt < 2; attempt += 1) {
      unwrap(
        await reschedule({
          taskId: series.id,
          occurrenceId: friday.id,
          scope: "series",
          date: "2026-12-04",
          hour: 18,
        }),
      );
    }

    clock.set(new Date("2026-12-08T08:00:00.000Z"));
    await tasks.commands.extendSeriesWindows();

    const dates = (await rows(series.id)).map((row) => localDate(row.startAt as Date));
    expect(new Set(dates).size).toBe(dates.length);
  });

  it("lo split conserva lo storico del Task vecchio e il seriesId condiviso", async () => {
    const series = await createSeries();
    clock.set(new Date("2026-12-01T08:00:00.000Z"));
    const completed = await occurrenceOn(series.id, "2026-12-02");
    unwrap(await tasks.commands.complete({ taskId: series.id, occurrenceId: completed.id }));
    // Toccata dopo X: resta al Task vecchio e il Task nuovo non la duplica.
    const touched = await occurrenceOn(series.id, "2026-12-11");
    unwrap(await tasks.commands.skip({ taskId: series.id, occurrenceId: touched.id }));
    const split = await occurrenceOn(series.id, "2026-12-07");

    const created = unwrap(
      await reschedule({
        taskId: series.id,
        occurrenceId: split.id,
        scope: "following",
        date: "2026-12-07",
        hour: 18,
      }),
    );

    expect(created.id).not.toBe(series.id);
    expect(created.seriesId).toBe(series.seriesId);
    expect(created.title).toBe(series.title);
    expect(created.recurrenceRule).toBe("FREQ=WEEKLY;BYDAY=MO,WE,FR");

    const old = await rows(series.id);
    const [oldTask] = await handle.db.select().from(taskTable).where(eq(taskTable.id, series.id));
    expect(oldTask?.recurrenceRule).toBe("FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20261206");
    expect(oldTask?.endedAt).not.toBeNull();
    expect(old.map((row) => localDate(row.startAt as Date))).toEqual([
      MONDAY,
      "2026-12-02",
      "2026-12-04",
      "2026-12-11",
    ]);
    expect(old.find((row) => row.id === completed.id)?.status).toBe("completed");

    const history = await tasks.queries.history(series.id, completed.id);
    expect(history?.length).toBeGreaterThan(0);

    const fresh = await rows(created.id);
    const freshDates = fresh.map((row) => localDate(row.startAt as Date));
    expect(freshDates[0]).toBe("2026-12-07");
    expect(freshDates).not.toContain("2026-12-11");
    expect(fresh.every((row) => row.startAt && localTime(row.startAt) === "18:00")).toBe(true);
  });

  it("lo split su un'occorrenza in ritardo riparte da lì", async () => {
    const series = await createSeries("FREQ=DAILY");
    clock.set(new Date("2026-12-05T08:00:00.000Z"));
    const overdue = await occurrenceOn(series.id, "2026-12-03");

    const created = unwrap(
      await reschedule({
        taskId: series.id,
        occurrenceId: overdue.id,
        scope: "following",
        date: "2026-12-03",
        hour: 7,
      }),
    );

    const old = await rows(series.id);
    expect(old.map((row) => localDate(row.startAt as Date))).toEqual([
      MONDAY,
      "2026-12-01",
      "2026-12-02",
    ]);
    expect(localDate((await rows(created.id))[0]?.startAt as Date)).toBe("2026-12-03");
  });

  it("rifiuta lo split sulla prima occorrenza e lo scope su un task una tantum", async () => {
    const series = await createSeries();
    const first = await occurrenceOn(series.id, MONDAY);

    const split = await reschedule({
      taskId: series.id,
      occurrenceId: first.id,
      scope: "following",
      date: MONDAY,
      hour: 18,
    });
    expect(split.ok ? null : split.error.code).toBe("domain_rule_violation");

    const single = unwrap(
      await tasks.commands.create({
        title: "Una volta",
        spaceId: null,
        schedule: { allDay: false, from: null, to: rome(MONDAY, 12) },
      }),
    );
    const oneOff = await reschedule({
      taskId: single.id,
      occurrenceId: single.occurrenceId,
      scope: "occurrence",
      date: MONDAY,
      hour: 14,
    });
    expect(oneOff.ok ? null : oneOff.error.code).toBe("domain_rule_violation");
  });
});

function localTime(instant: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: ROME,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(instant);
}

describe("POST /api/tasks/{taskId}/reschedule", () => {
  /** Lunedì prossimo alle 10:00 a Roma, per la serie creata con l'orologio vero. */
  function nextMonday(): string {
    const today = localDate(new Date());
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    return addDays(today, (1 - weekday + 7) % 7 || 7);
  }

  async function createOverHttp(anchor: string) {
    const response = await post(
      "/api/tasks",
      createTaskRequestFactory({
        commandId: newId(),
        title: "Corsa",
        schedule: { allDay: false, from: null, to: new Date(rome(anchor, 10)).toISOString() },
        recurrenceRule: "FREQ=WEEKLY;BYDAY=MO,WE",
      }),
    );
    const parsed = taskResponseSchema.safeParse(await response.json());
    if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
    return parsed.data.data;
  }

  it("applica «Tutta la serie» e risponde con il task documentato", async () => {
    const anchor = nextMonday();
    const series = await createOverHttp(anchor);

    const response = await post(
      `/api/tasks/${series.id}/reschedule`,
      rescheduleTaskRequestFactory({
        commandId: newId(),
        occurrenceId: series.occurrenceId,
        expectedVersion: series.version,
        scope: "series",
        schedule: { allDay: false, from: null, to: rome(anchor, 11) },
      }),
    );
    const parsed = taskResponseSchema.safeParse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.data.schedule?.to).toBe(rome(anchor, 11));
    expect(parsed.data?.data.version).toBe(series.version + 1);
  });

  it("risponde 409 con una versione superata e 422 sulla prima occorrenza", async () => {
    const anchor = nextMonday();
    const series = await createOverHttp(anchor);

    const stale = await post(
      `/api/tasks/${series.id}/reschedule`,
      rescheduleTaskRequestFactory({
        commandId: newId(),
        occurrenceId: series.occurrenceId,
        expectedVersion: series.version + 5,
        schedule: { allDay: false, from: null, to: rome(anchor, 11) },
      }),
    );
    expect(stale.status).toBe(409);

    const first = await post(
      `/api/tasks/${series.id}/reschedule`,
      rescheduleTaskRequestFactory({
        commandId: newId(),
        occurrenceId: series.occurrenceId,
        expectedVersion: series.version,
        scope: "following",
        schedule: { allDay: false, from: null, to: rome(anchor, 11) },
      }),
    );
    const error = errorEnvelopeSchema.safeParse(await first.json());
    expect(first.status).toBe(422);
    expect(error.data?.error.code).toBe("domain_rule_violation");
  });
});
