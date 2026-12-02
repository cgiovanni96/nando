import { newId } from "@nando/kernel";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { errorEnvelopeSchema } from "@api/http/envelope";
import {
  cancelSeriesRequestFactory,
  removeRecurrenceRequestFactory,
  setRecurrenceRequestFactory,
  taskHistoryResponseSchema,
  taskResponseSchema,
  type TaskDto,
} from "@api/http/tasks/contract";
import { createTask, deleteTask, get, handle, post } from "./helpers";

afterAll(async () => {
  await handle.close();
});

const ROME = "Europe/Rome";
const DAY_MS = 86_400_000;
const FREQ_DAILY = "FREQ=DAILY";
const romeDate = new Intl.DateTimeFormat("en-CA", { timeZone: ROME });

type OccurrenceRow = {
  id: string;
  status: string;
  recurrence_at: Date;
  closed_at: Date | null;
};

type OutboxRow = { type: string };

/** Scarto dell'orologio locale di Rome rispetto a UTC, come fa il core. */
function offsetAt(instantMs: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: ROME,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instantMs));
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
  const wall =
    Date.UTC(part("year"), part("month") - 1, part("day")) +
    part("hour") * 3_600_000 +
    part("minute") * 60_000 +
    part("second") * 1_000 +
    new Date(instantMs).getUTCMilliseconds();

  return wall - instantMs;
}

/** Mezzanotte locale di Rome per un giorno `YYYY-MM-DD`. */
function localMidnight(date: string): Date {
  const requested = Date.parse(`${date}T00:00:00.000Z`);
  return new Date(requested - offsetAt(requested));
}

/** Giorno locale di Rome spostato di `offset` giorni da oggi. */
function localDay(offset: number): string {
  const today = romeDate.format(new Date());
  const [year = 0, month = 1, day = 1] = today.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day) + offset * DAY_MS);

  return shifted.toISOString().slice(0, 10);
}

/** Giorno locale di Rome che contiene l'istante salvato in `recurrence_at`. */
function localDayOf(instant: Date | string): string {
  return romeDate.format(new Date(instant));
}

/** Giorni locali da `fromOffset` in poi la cui mezzanotte precede `to`. */
function expectedDays(fromOffset: number, to: Date): string[] {
  const days: string[] = [];
  for (let offset = fromOffset; ; offset += 1) {
    const date = localDay(offset);
    if (localMidnight(date).getTime() >= to.getTime()) break;
    days.push(date);
  }
  return days;
}

function windowEnd(): Date {
  return new Date(Date.now() + 30 * DAY_MS);
}

function first<T>(items: T[]): T {
  const [item] = items;
  if (!item) throw new Error("Nessuna riga.");
  return item;
}

async function occurrences(taskId: string): Promise<OccurrenceRow[]> {
  const result = await handle.db.execute<OccurrenceRow>(sql`
    select id, status, recurrence_at, closed_at
    from task_occurrence
    where task_id = ${taskId}
    order by recurrence_at, id
  `);

  return [...result];
}

async function outboxRows(taskId: string): Promise<OutboxRow[]> {
  const result = await handle.db.execute<OutboxRow>(sql`
    select type
    from outbox
    where aggregate_id = ${taskId}
    order by occurred_at, type
  `);

  return [...result];
}

function countType(rows: OutboxRow[], type: string): number {
  return rows.filter((row) => row.type === type).length;
}

async function completions(taskId: string): Promise<{ id: string; occurrence_id: string }[]> {
  const result = await handle.db.execute<{ id: string; occurrence_id: string }>(sql`
    select c.id, c.occurrence_id
    from task_completion c
    join task_occurrence o on o.id = c.occurrence_id
    where o.task_id = ${taskId}
    order by c.occurred_at
  `);

  return [...result];
}

async function send(path: string, payload: unknown) {
  const response = await post(path, payload);
  return { status: response.status, body: await response.json() };
}

function parseTask(body: unknown): TaskDto {
  const parsed = taskResponseSchema.safeParse(body);

  expect(parsed.success).toBe(true);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error));

  return parsed.data.data;
}

async function setRecurrence(taskId: string, rule = FREQ_DAILY): Promise<TaskDto> {
  const response = await send(
    `/api/tasks/${taskId}/set-recurrence`,
    setRecurrenceRequestFactory({ commandId: newId(), recurrenceRule: rule }),
  );

  expect(response.status).toBe(200);
  return parseTask(response.body);
}

async function removeRecurrence(taskId: string): Promise<TaskDto> {
  const response = await send(
    `/api/tasks/${taskId}/remove-recurrence`,
    removeRecurrenceRequestFactory({ commandId: newId() }),
  );

  expect(response.status).toBe(200);
  return parseTask(response.body);
}

async function cancelSeries(taskId: string): Promise<TaskDto> {
  const response = await send(
    `/api/tasks/${taskId}/cancel-series`,
    cancelSeriesRequestFactory({ commandId: newId() }),
  );

  expect(response.status).toBe(200);
  return parseTask(response.body);
}

describe("series and recurrence routes", () => {
  it("set-recurrence keeps the completed occurrence as the first of the series", async () => {
    const task = await createTask({
      title: "Serie dal completato",
      schedule: { allDay: true, from: null, to: localDay(1) },
    });
    const completed = await send(`/api/tasks/${task.id}/complete`, { commandId: newId() });
    expect(completed.status).toBe(200);
    const anchor = parseTask(completed.body);
    expect(anchor.status).toBe("completed");

    const series = await setRecurrence(task.id);
    expect(series.id).toBe(task.id);
    expect(series.seriesId).toBe(task.id);
    expect(series.recurrenceRule).toBe(FREQ_DAILY);

    const rows = await occurrences(task.id);
    const anchorRow = first(rows);
    expect(anchorRow.id).toBe(anchor.occurrenceId);
    expect(anchorRow.status).toBe("completed");
    expect(localDayOf(anchorRow.recurrence_at)).toBe(localDay(1));

    const earliest = Math.min(...rows.map((row) => new Date(row.recurrence_at).getTime()));
    expect(new Date(anchorRow.recurrence_at).getTime()).toBe(earliest);

    const days = rows.map((row) => localDayOf(row.recurrence_at));
    expect(days).toEqual(expectedDays(1, windowEnd()));
    expect(rows.filter((row) => row.status === "open")).toHaveLength(rows.length - 1);

    const history = await get(`/api/tasks/${task.id}/history?occurrenceId=${anchor.occurrenceId}`);
    const parsedHistory = taskHistoryResponseSchema.safeParse(await history.json());
    expect(history.status).toBe(200);
    expect(parsedHistory.success).toBe(true);
    expect(
      parsedHistory.success ? parsedHistory.data.data.items.map((item) => item.kind) : [],
    ).toEqual(["completed"]);
  });

  it("set-recurrence refuses an existing rule, a missing Schedule and an invalid rule", async () => {
    const existing = await createTask({
      title: "Già una serie",
      schedule: { allDay: true, from: null, to: localDay(1) },
    });
    await setRecurrence(existing.id);

    const already = await send(
      `/api/tasks/${existing.id}/set-recurrence`,
      setRecurrenceRequestFactory({ commandId: newId() }),
    );
    const alreadyError = errorEnvelopeSchema.parse(already.body);
    expect(already.status).toBe(422);
    expect(alreadyError.error.code).toBe("domain_rule_violation");

    const withoutSchedule = await createTask({ title: "Senza Schedule" });
    const missing = await send(
      `/api/tasks/${withoutSchedule.id}/set-recurrence`,
      setRecurrenceRequestFactory({ commandId: newId() }),
    );
    const missingError = errorEnvelopeSchema.parse(missing.body);
    expect(missing.status).toBe(400);
    expect(missingError.error.code).toBe("validation_error");

    const invalidRule = await createTask({
      title: "Regola non valida",
      schedule: { allDay: true, from: null, to: localDay(1) },
    });
    const invalid = await send(
      `/api/tasks/${invalidRule.id}/set-recurrence`,
      setRecurrenceRequestFactory({ commandId: newId(), recurrenceRule: "FREQ=HOURLY" }),
    );
    const invalidError = errorEnvelopeSchema.parse(invalid.body);
    expect(invalid.status).toBe(400);
    expect(invalidError.error.code).toBe("validation_error");
  });

  it("remove-recurrence keeps the past and the next occurrence, cancels the rest", async () => {
    const task = await createTask({
      title: "Serie senza regola",
      schedule: { allDay: true, from: null, to: localDay(-3) },
    });
    await setRecurrence(task.id);

    const past = (await occurrences(task.id)).find(
      (row) => localDayOf(row.recurrence_at) === localDay(-2),
    );
    expect(past).toBeDefined();

    const completed = await send(`/api/tasks/${task.id}/complete`, {
      commandId: newId(),
      occurrenceId: past?.id,
    });
    expect(completed.status).toBe(200);

    const before = await completions(task.id);
    const removed = await removeRecurrence(task.id);
    expect(removed.recurrenceRule).toBeNull();

    const byDay = new Map(
      (await occurrences(task.id)).map((row) => [localDayOf(row.recurrence_at), row] as const),
    );
    expect(byDay.get(localDay(-3))?.status).toBe("open");
    expect(byDay.get(localDay(-2))?.status).toBe("completed");
    expect(byDay.get(localDay(-1))?.status).toBe("open");
    expect(byDay.get(localDay(0))?.status).toBe("open");
    expect(byDay.get(localDay(1))?.status).toBe("open");

    for (const day of expectedDays(2, windowEnd())) {
      const row = byDay.get(day);
      expect(row?.status).toBe("cancelled");
      expect(row?.closed_at).not.toBeNull();
    }

    expect(await completions(task.id)).toEqual(before);
    expect(before).toHaveLength(1);
  });

  it("cancel-series closes every future occurrence and writes the series event once", async () => {
    const task = await createTask({
      title: "Serie da cancellare",
      schedule: { allDay: true, from: null, to: localDay(-2) },
    });
    await setRecurrence(task.id);

    const expectedFuture = expectedDays(1, windowEnd());
    const cancelled = await cancelSeries(task.id);
    expect(cancelled.endedAt).not.toBeNull();
    expect(cancelled.recurrenceRule).toBe(FREQ_DAILY);

    const byDay = new Map(
      (await occurrences(task.id)).map((row) => [localDayOf(row.recurrence_at), row] as const),
    );
    for (const offset of [-2, -1, 0]) {
      expect(byDay.get(localDay(offset))?.status).toBe("open");
    }
    for (const day of expectedFuture) {
      expect(byDay.get(day)?.status).toBe("cancelled");
    }

    const rows = await outboxRows(task.id);
    expect(countType(rows, "TaskSeriesCancelled")).toBe(1);
    expect(countType(rows, "TaskOccurrenceClosed")).toBe(expectedFuture.length);

    const again = await send(
      `/api/tasks/${task.id}/cancel-series`,
      cancelSeriesRequestFactory({ commandId: newId() }),
    );
    expect(again.status).toBe(200);
    parseTask(again.body);
    expect(await outboxRows(task.id)).toHaveLength(rows.length);

    const oneOff = await createTask({ title: "Una tantum" });
    const refused = await send(
      `/api/tasks/${oneOff.id}/cancel-series`,
      cancelSeriesRequestFactory({ commandId: newId() }),
    );
    const refusedError = errorEnvelopeSchema.parse(refused.body);
    expect(refused.status).toBe(422);
    expect(refusedError.error.code).toBe("domain_rule_violation");
  });

  it("a replay with the same commandId returns the same body", async () => {
    const task = await createTask({
      title: "Replay della serie",
      schedule: { allDay: true, from: null, to: localDay(1) },
    });
    const payload = setRecurrenceRequestFactory({
      commandId: newId(),
      recurrenceRule: FREQ_DAILY,
    });

    const firstRun = await send(`/api/tasks/${task.id}/set-recurrence`, payload);
    const replay = await send(`/api/tasks/${task.id}/set-recurrence`, payload);

    expect(firstRun.status).toBe(200);
    expect(replay.status).toBe(200);
    expect(parseTask(replay.body)).toEqual(parseTask(firstRun.body));
    expect(await occurrences(task.id)).toHaveLength(expectedDays(1, windowEnd()).length);
  });

  it("the three routes answer 404 on a deleted series without writing", async () => {
    const task = await createTask({
      title: "Serie cancellata",
      schedule: { allDay: true, from: null, to: localDay(1) },
    });
    await setRecurrence(task.id);
    await deleteTask(task.id);

    const beforeOccurrences = await occurrences(task.id);
    const beforeOutbox = await outboxRows(task.id);

    const attempts = [
      { path: "set-recurrence", body: setRecurrenceRequestFactory({ commandId: newId() }) },
      { path: "remove-recurrence", body: removeRecurrenceRequestFactory({ commandId: newId() }) },
      { path: "cancel-series", body: cancelSeriesRequestFactory({ commandId: newId() }) },
    ];

    for (const attempt of attempts) {
      const response = await send(`/api/tasks/${task.id}/${attempt.path}`, attempt.body);
      const error = errorEnvelopeSchema.parse(response.body);
      expect(response.status).toBe(404);
      expect(error.error.code).toBe("not_found");
    }

    expect(await occurrences(task.id)).toEqual(beforeOccurrences);
    expect(await outboxRows(task.id)).toHaveLength(beforeOutbox.length);
  });
});
