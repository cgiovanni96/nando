import { newId } from "@nando/kernel";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { errorEnvelopeSchema } from "@api/http/envelope";
import {
  createTaskRequestFactory,
  taskCommandRequestFactory,
  taskHistoryResponseSchema,
  taskResponseSchema,
  updateTaskRequestFactory,
  type TaskDto,
} from "@api/http/tasks/contract";
import { occurrenceCommandRequestFactory } from "@api/http/tasks/contract/shared";
import { createTask, get, handle, post } from "./helpers";

afterAll(async () => {
  await handle.close();
});

const ROME = "Europe/Rome";
const RULE = "FREQ=WEEKLY;BYDAY=MO,WE";
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const formatter = new Intl.DateTimeFormat("en-US", {
  timeZone: ROME,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function part(instant: Date, type: Intl.DateTimeFormatPartTypes): string {
  return formatter.formatToParts(instant).find((entry) => entry.type === type)?.value ?? "";
}

/** Giorno locale a Roma dell'istante. */
function romeDate(instant: Date): string {
  return `${part(instant, "year")}-${part(instant, "month")}-${part(instant, "day")}`;
}

/** Orologio locale a Roma dell'istante, letto come se fosse UTC. */
function romeWallMs(instant: Date): number {
  const value = (type: Intl.DateTimeFormatPartTypes) => Number(part(instant, type));
  return Date.UTC(value("year"), value("month") - 1, value("day"), value("hour"), value("minute"));
}

/** Istante di un'ora locale a Roma, con aritmetica di data e lo scarto del fuso. */
function romeInstant(date: string, hour: number): Date {
  const wall = Date.parse(`${date}T00:00:00Z`) + hour * HOUR_MS;
  const offset = romeWallMs(new Date(wall)) - wall;
  return new Date(wall - offset);
}

/** Somma giorni a una data `YYYY-MM-DD` con aritmetica UTC. */
function addDays(date: string, days: number): string {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

/** Prossimo lunedì, mai oggi, alla data locale data. */
function nextMonday(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const delta = (1 - weekday + 7) % 7 || 7;
  return addDays(date, delta);
}

/** Lunedi e mercoledi alle 10:00 locali dall'ancora fino alla fine finestra (esclusa). */
function expectedOccurrences(anchor: string, windowEnd: Date): Date[] {
  const expected: Date[] = [];

  for (let date = anchor; ; date = addDays(date, 1)) {
    const at = romeInstant(date, 10);
    if (at.getTime() >= windowEnd.getTime()) break;

    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday === 1 || weekday === 3) expected.push(at);
  }

  return expected;
}

type OccurrenceRow = {
  id: string;
  status: string;
  recurrence_at: Date | string | null;
  end_at: Date | string | null;
};

async function occurrences(taskId: string): Promise<OccurrenceRow[]> {
  const result = await handle.db.execute<OccurrenceRow>(sql`
    select id, status, recurrence_at, end_at
    from task_occurrence
    where task_id = ${taskId}
    order by recurrence_at
  `);

  return [...result];
}

async function scheduledEvents(taskId: string): Promise<number> {
  const result = await handle.db.execute<{ count: number | string }>(sql`
    select count(*) as count
    from outbox
    where aggregate_id = ${taskId} and type = 'TaskOccurrenceScheduled'
  `);

  return Number([...result][0]?.count ?? 0);
}

function iso(value: Date | string | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

async function parsedTask(response: Response): Promise<TaskDto> {
  const parsed = taskResponseSchema.safeParse(await response.json());

  expect(parsed.success).toBe(true);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
  return parsed.data.data;
}

async function parsedError(response: Response): Promise<{ code: string }> {
  const parsed = errorEnvelopeSchema.safeParse(await response.json());

  expect(parsed.success).toBe(true);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
  return parsed.data.error;
}

/** Crea una serie ancorata all'istante dato, con la regola di lunedì e mercoledì. */
async function createSeries(anchor: Date): Promise<TaskDto> {
  const response = await post(
    "/api/tasks",
    createTaskRequestFactory({
      commandId: newId(),
      title: "Palestra",
      schedule: { allDay: false, from: null, to: anchor.toISOString() },
      recurrenceRule: RULE,
    }),
  );

  expect(response.status).toBe(200);
  return parsedTask(response);
}

async function completeOccurrence(taskId: string, occurrenceId: string): Promise<TaskDto> {
  const response = await post(
    `/api/tasks/${taskId}/complete`,
    occurrenceCommandRequestFactory({ commandId: newId(), occurrenceId }),
  );

  expect(response.status).toBe(200);
  return parsedTask(response);
}

function anchorForToday(): { date: string; instant: Date } {
  const date = nextMonday(romeDate(new Date()));
  return { date, instant: romeInstant(date, 10) };
}

describe("series and occurrences on the wire", () => {
  it("creates a weekly series with every Monday and Wednesday occurrence in the window", async () => {
    const { date, instant } = anchorForToday();
    const windowEnd = new Date(Date.now() + 30 * DAY_MS);
    const expected = expectedOccurrences(date, windowEnd);

    const series = await createSeries(instant);

    expect(series.seriesId).toBe(series.id);
    expect(series.occurrenceId).not.toBe(series.id);
    expect(series.recurrenceRule).toBe(RULE);
    expect(series.endedAt).toBeNull();
    expect(series.schedule).toEqual({
      allDay: false,
      from: null,
      to: instant.toISOString(),
      timeZone: ROME,
    });

    const rows = await occurrences(series.id);
    expect(rows).toHaveLength(expected.length);
    expect(rows.map((row) => iso(row.recurrence_at))).toEqual(
      expected.map((at) => at.toISOString()),
    );
    expect(rows.map((row) => iso(row.end_at))).toEqual(expected.map((at) => at.toISOString()));
    expect(rows.every((row) => row.status === "open")).toBe(true);

    // Un evento di pianificazione per ogni occorrenza materializzata.
    expect(await scheduledEvents(series.id)).toBe(expected.length);
  });

  it("completes one occurrence by id without touching the others", async () => {
    const { instant } = anchorForToday();
    const series = await createSeries(instant);
    const before = await occurrences(series.id);
    const second = before[1];
    if (!second) throw new Error("Occorrenza mancante.");

    const completed = await completeOccurrence(series.id, second.id);
    expect(completed.occurrenceId).toBe(second.id);
    expect(completed.status).toBe("completed");

    const after = await occurrences(series.id);
    expect(after).toHaveLength(before.length);
    expect(after[0]?.status).toBe("open");
    expect(after[1]?.status).toBe("completed");

    for (const [index, row] of after.entries()) {
      const previous = before[index];
      expect(row.id).toBe(previous?.id);
      expect(iso(row.recurrence_at)).toBe(iso(previous?.recurrence_at ?? null));
      expect(iso(row.end_at)).toBe(iso(previous?.end_at ?? null));
      if (index !== 1) expect(row.status).toBe("open");
    }
  });

  it("refuses a series command without occurrenceId and rejects another task's occurrence", async () => {
    const { instant } = anchorForToday();
    const series = await createSeries(instant);
    const other = await createTask({ title: "Una tantum" });

    const missing = await post(
      `/api/tasks/${series.id}/complete`,
      taskCommandRequestFactory({ commandId: newId() }),
    );
    expect(missing.status).toBe(400);
    expect((await parsedError(missing)).code).toBe("validation_error");

    const foreign = await post(
      `/api/tasks/${series.id}/complete`,
      occurrenceCommandRequestFactory({
        commandId: newId(),
        occurrenceId: other.occurrenceId,
      }),
    );
    expect(foreign.status).toBe(404);
    expect((await parsedError(foreign)).code).toBe("not_found");

    const rows = await occurrences(series.id);
    expect(rows.every((row) => row.status === "open")).toBe(true);
  });

  it("reads one occurrence and its history by occurrenceId", async () => {
    const { instant } = anchorForToday();
    const series = await createSeries(instant);
    const rows = await occurrences(series.id);
    const second = rows[1];
    if (!second) throw new Error("Occorrenza mancante.");

    await completeOccurrence(series.id, second.id);

    const read = await get(`/api/tasks/${series.id}?occurrenceId=${second.id}`);
    expect(read.status).toBe(200);
    const occurrence = await parsedTask(read);
    expect(occurrence.occurrenceId).toBe(second.id);
    expect(occurrence.status).toBe("completed");

    const history = await get(`/api/tasks/${series.id}/history?occurrenceId=${second.id}`);
    expect(history.status).toBe(200);
    const historyParsed = taskHistoryResponseSchema.safeParse(await history.json());
    expect(historyParsed.success).toBe(true);
    if (!historyParsed.success) throw new Error(JSON.stringify(historyParsed.error));
    expect(historyParsed.data.data.items.map((entry) => entry.kind)).toEqual(["completed"]);
  });

  it("rejects a rule without a schedule and an invalid rule", async () => {
    const withoutSchedule = await post(
      "/api/tasks",
      createTaskRequestFactory({
        commandId: newId(),
        title: "Senza ancora",
        recurrenceRule: RULE,
        schedule: null,
      }),
    );
    expect(withoutSchedule.status).toBe(400);
    expect((await parsedError(withoutSchedule)).code).toBe("validation_error");

    const invalidRule = await post(
      "/api/tasks",
      createTaskRequestFactory({
        commandId: newId(),
        title: "Regola oraria",
        recurrenceRule: "FREQ=HOURLY",
        schedule: { allDay: false, from: null, to: new Date(Date.now() + DAY_MS).toISOString() },
      }),
    );
    expect(invalidRule.status).toBe(400);
    expect((await parsedError(invalidRule)).code).toBe("validation_error");
  });

  it("refuses a different schedule on a series and accepts the same one", async () => {
    const { instant } = anchorForToday();
    const series = await createSeries(instant);
    const schedule = { allDay: false as const, from: null, to: instant.toISOString() };

    const changed = await post(
      `/api/tasks/${series.id}/update`,
      updateTaskRequestFactory({
        commandId: newId(),
        occurrenceId: series.occurrenceId,
        expectedVersion: series.version,
        title: series.title,
        spaceId: null,
        schedule: {
          allDay: false,
          from: null,
          to: new Date(instant.getTime() + HOUR_MS).toISOString(),
        },
      }),
    );
    expect(changed.status).toBe(422);
    expect((await parsedError(changed)).code).toBe("domain_rule_violation");

    const same = await post(
      `/api/tasks/${series.id}/update`,
      updateTaskRequestFactory({
        commandId: newId(),
        occurrenceId: series.occurrenceId,
        expectedVersion: series.version,
        title: "Palestra aggiornata",
        spaceId: null,
        schedule,
      }),
    );
    expect(same.status).toBe(200);
    const updated = await parsedTask(same);
    expect(updated.title).toBe("Palestra aggiornata");
    expect(updated.recurrenceRule).toBe(RULE);
  });

  it("keeps a one-off task working without occurrenceId", async () => {
    const task = await createTask({ title: "Comprare il pane" });

    expect(task.seriesId).toBe(task.id);
    expect(task.recurrenceRule).toBeNull();
    expect(task.endedAt).toBeNull();
    expect(task.occurrenceId).not.toBe(task.id);

    const response = await post(
      `/api/tasks/${task.id}/complete`,
      taskCommandRequestFactory({ commandId: newId() }),
    );
    expect(response.status).toBe(200);
    expect((await parsedTask(response)).status).toBe("completed");
  });
});
