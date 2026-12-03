import { localDate } from "@nando/core";
import { newId } from "@nando/kernel";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { boardResponseSchema, type BoardItemDto } from "@api/http/board/contract";
import { errorEnvelopeSchema } from "@api/http/envelope";
import {
  createTaskRequestFactory,
  skipEarlierRequestFactory,
  skipEarlierResponseSchema,
  taskHistoryResponseSchema,
  taskResponseSchema,
  type TaskDto,
} from "@api/http/tasks/contract";
import { occurrenceCommandRequestFactory } from "@api/http/tasks/contract/shared";
import { createSpace, get, handle, post } from "./helpers";

afterAll(async () => {
  await handle.close();
});

const ROME = "Europe/Rome";
const today = localDate(new Date(), ROME);

/** Somma giorni a una data `YYYY-MM-DD` con aritmetica UTC. */
function addDays(date: string, days: number): string {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Serie giornaliera di un giorno intero ancorata dieci giorni fa: le dieci
 * occorrenze fino a ieri sono in ritardo, oggi scade oggi.
 */
async function createIgnoredDailySeries(spaceId: string): Promise<TaskDto> {
  const response = await post(
    "/api/tasks",
    createTaskRequestFactory({
      commandId: newId(),
      title: "Meditare 10 minuti",
      spaceId,
      schedule: { allDay: true, from: null, to: addDays(today, -10) },
      recurrenceRule: "FREQ=DAILY",
    }),
  );
  const parsed = taskResponseSchema.safeParse(await response.json());

  expect(response.status).toBe(200);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
  return parsed.data.data;
}

type OccurrenceRow = { id: string; status: string; end_date: string };

/** Occorrenze del task per giorno di scadenza. */
async function occurrencesByDay(taskId: string): Promise<Map<string, OccurrenceRow>> {
  const result = await handle.db.execute<OccurrenceRow>(sql`
    select id, status, end_date::text as end_date
    from task_occurrence
    where task_id = ${taskId}
  `);

  return new Map([...result].map((row) => [row.end_date, row]));
}

function occurrenceOn(rows: Map<string, OccurrenceRow>, date: string): OccurrenceRow {
  const row = rows.get(date);
  if (!row) throw new Error(`Nessuna occorrenza il ${date}`);
  return row;
}

async function readColumn(status: string, spaceId: string): Promise<BoardItemDto[]> {
  const response = await get(`/api/board?status=${status}&spaceId=${spaceId}&limit=100`);
  const parsed = boardResponseSchema.safeParse(await response.json());

  expect(response.status).toBe(200);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
  return parsed.data.data.items;
}

async function skipEarlier(taskId: string, occurrenceId: string): Promise<Response> {
  return post(
    `/api/tasks/${taskId}/skip-earlier`,
    skipEarlierRequestFactory({ commandId: newId(), occurrenceId }),
  );
}

describe("serie nella board e «Salta le precedenti»", () => {
  it("una serie giornaliera ignorata dà l'ultimo ritardo con il conteggio e la prossima", async () => {
    const space = await createSpace("Serie board");
    const series = await createIgnoredDailySeries(space.id);

    const open = await readColumn("open", space.id);

    expect(open.map((item) => item.dueDate)).toEqual([addDays(today, -1), today]);
    expect(open.map((item) => item.earlierOpenCount)).toEqual([9, 0]);
    expect(open.every((item) => item.seriesId === series.seriesId)).toBe(true);
    expect(open[0]?.recurrence?.freq).toBe("daily");
    expect(open[0]?.recurrence?.label[0]?.key).toBe("task.recurrence.frequency.daily");
    expect(open[0]?.temporalState).toBe("overdue");
  });

  it("le in corso restano nella loro colonna e fuori dal conteggio", async () => {
    const space = await createSpace("Serie in corso");
    const series = await createIgnoredDailySeries(space.id);
    const rows = await occurrencesByDay(series.id);
    const started = occurrenceOn(rows, addDays(today, -5));

    const start = await post(
      `/api/tasks/${series.id}/start`,
      occurrenceCommandRequestFactory({ commandId: newId(), occurrenceId: started.id }),
    );
    expect(start.status).toBe(200);

    const open = await readColumn("open", space.id);
    const inProgress = await readColumn("in_progress", space.id);

    expect(open.map((item) => item.earlierOpenCount)).toEqual([8, 0]);
    expect(inProgress.map((item) => item.occurrenceId)).toEqual([started.id]);
    expect(inProgress[0]?.earlierOpenCount).toBe(0);
  });

  it("salta le open precedenti, lascia le in corso e registra lo storico", async () => {
    const space = await createSpace("Salta le precedenti");
    const series = await createIgnoredDailySeries(space.id);
    const rows = await occurrencesByDay(series.id);
    const latest = occurrenceOn(rows, addDays(today, -1));
    const started = occurrenceOn(rows, addDays(today, -5));
    const skippedOne = occurrenceOn(rows, addDays(today, -10));

    await post(
      `/api/tasks/${series.id}/start`,
      occurrenceCommandRequestFactory({ commandId: newId(), occurrenceId: started.id }),
    );

    const response = await skipEarlier(series.id, latest.id);
    const parsed = skipEarlierResponseSchema.safeParse(await response.json());

    expect(response.status).toBe(200);
    if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
    expect(parsed.data.data.skippedCount).toBe(8);
    expect(parsed.data.data.task.occurrenceId).toBe(latest.id);
    expect(parsed.data.data.task.status).toBe("open");

    const after = await occurrencesByDay(series.id);
    expect(occurrenceOn(after, addDays(today, -5)).status).toBe("in_progress");
    expect(occurrenceOn(after, addDays(today, -1)).status).toBe("open");
    expect(occurrenceOn(after, today).status).toBe("open");
    expect(
      [...after.values()].filter((row) => row.status === "skipped").map((row) => row.end_date),
    ).toHaveLength(8);

    const history = await get(`/api/tasks/${series.id}/history?occurrenceId=${skippedOne.id}`);
    const entries = taskHistoryResponseSchema.safeParse(await history.json());
    if (!entries.success) throw new Error(JSON.stringify(entries.error));
    expect(entries.data.data.items.map((item) => item.kind)).toEqual(["skipped"]);

    const open = await readColumn("open", space.id);
    expect(open.map((item) => [item.dueDate, item.earlierOpenCount])).toEqual([
      [addDays(today, -1), 0],
      [today, 0],
    ]);

    // Senza altre precedenti il comando non scrive nulla.
    const again = await skipEarlier(series.id, latest.id);
    const replayed = skipEarlierResponseSchema.safeParse(await again.json());
    if (!replayed.success) throw new Error(JSON.stringify(replayed.error));
    expect(replayed.data.data.skippedCount).toBe(0);
  });

  it("rifiuta un'occorrenza non in ritardo e una di un altro task", async () => {
    const space = await createSpace("Salta errori");
    const series = await createIgnoredDailySeries(space.id);
    const other = await createIgnoredDailySeries(space.id);
    const rows = await occurrencesByDay(series.id);
    const otherRows = await occurrencesByDay(other.id);

    const notLate = await skipEarlier(series.id, occurrenceOn(rows, today).id);
    const notLateBody = errorEnvelopeSchema.safeParse(await notLate.json());
    expect(notLate.status).toBe(422);
    expect(notLateBody.success && notLateBody.data.error.code).toBe("domain_rule_violation");

    const foreign = await skipEarlier(series.id, occurrenceOn(otherRows, addDays(today, -1)).id);
    expect(foreign.status).toBe(404);

    const untouched = await occurrencesByDay(series.id);
    expect([...untouched.values()].every((row) => row.status === "open")).toBe(true);
  });
});
