import { createTaskModule } from "@nando/core";
import { newId, systemClock } from "@nando/kernel";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { createTaskEventOutbox } from "@api/http/app";
import {
  reopenTaskRequestFactory,
  taskCommandRequestFactory,
  taskHistoryResponseSchema,
  taskResponseSchema,
} from "@api/http/tasks/contract";
import { config, createTask, get, handle, post, readTask } from "./helpers";

afterAll(async () => {
  await handle.close();
});

type OutboxPayload = {
  taskId: string;
  seriesId?: string;
  occurrenceId: string;
  completionId?: string;
  activityId?: string;
  rectificationId?: string;
  status?: string;
  occurredAt: string;
};

type OutboxRow = {
  type: string;
  aggregate_type: string;
  aggregate_id: string;
  status: string;
  payload: OutboxPayload;
};

type CompletionRow = {
  id: string;
  occurrence_id: string;
  activity_id: string;
};

async function outboxRows(taskId: string): Promise<OutboxRow[]> {
  const result = await handle.db.execute<OutboxRow>(sql`
    select type, aggregate_type, aggregate_id, status, payload
    from outbox
    where aggregate_id = ${taskId}
    order by occurred_at, type
  `);

  return [...result];
}

async function completionRow(taskId: string): Promise<CompletionRow | undefined> {
  const result = await handle.db.execute<CompletionRow>(sql`
    select c.id, c.occurrence_id, c.activity_id
    from task_completion c
    join task_occurrence o on o.id = c.occurrence_id
    where o.task_id = ${taskId}
    order by c.occurred_at
  `);

  return [...result][0];
}

async function rectificationRow(completionId: string): Promise<{ id: string } | undefined> {
  const result = await handle.db.execute<{ id: string }>(sql`
    select id from task_rectification where completion_id = ${completionId}
  `);

  return [...result][0];
}

function typeOf(rows: OutboxRow[], type: string): OutboxRow {
  const row = rows.find((candidate) => candidate.type === type);

  if (!row) throw new Error(`Evento ${type} assente.`);
  return row;
}

function types(rows: OutboxRow[]): string[] {
  return rows.map((row) => row.type).sort();
}

async function command(
  taskId: string,
  action: "complete" | "start" | "skip",
  commandId = newId(),
): Promise<void> {
  const response = await post(
    `/api/tasks/${taskId}/${action}`,
    taskCommandRequestFactory({ commandId }),
  );
  const parsed = taskResponseSchema.safeParse(await response.json());

  expect(response.status).toBe(200);
  expect(parsed.success).toBe(true);
}

async function reopenTask(taskId: string): Promise<void> {
  const response = await post(
    `/api/tasks/${taskId}/reopen`,
    reopenTaskRequestFactory({ commandId: newId() }),
  );

  expect(response.status).toBe(200);
}

describe("task outbox", () => {
  it("completing a task writes TaskCompleted and TaskOccurrenceClosed", async () => {
    const task = await createTask({ title: "Evento di completamento" });

    await command(task.id, "complete");

    const rows = await outboxRows(task.id);
    expect(types(rows)).toEqual(["TaskCompleted", "TaskOccurrenceClosed"]);

    const completed = typeOf(rows, "TaskCompleted");
    const closed = typeOf(rows, "TaskOccurrenceClosed");

    expect(completed).toMatchObject({
      aggregate_type: "task",
      aggregate_id: task.id,
      status: "pending",
    });
    expect(closed).toMatchObject({
      aggregate_type: "task",
      aggregate_id: task.id,
      status: "pending",
    });

    const completion = await completionRow(task.id);
    expect(completion).toBeDefined();
    expect(completed.payload).toMatchObject({
      taskId: task.id,
      occurrenceId: completion?.occurrence_id,
      completionId: completion?.id,
      activityId: completion?.activity_id,
    });
    expect(closed.payload).toMatchObject({
      taskId: task.id,
      seriesId: task.id,
      occurrenceId: completion?.occurrence_id,
      status: "completed",
    });

    const history = await get(`/api/tasks/${task.id}/history`);
    const parsed = taskHistoryResponseSchema.safeParse(await history.json());
    expect(history.status).toBe(200);
    expect(parsed.success ? parsed.data.data.items.map((item) => item.kind) : []).toEqual([
      "completed",
    ]);
  });

  it("replaying the same complete command leaves the same two rows", async () => {
    const task = await createTask({ title: "Replay del comando" });
    const commandId = newId();

    await command(task.id, "complete", commandId);
    await command(task.id, "complete", commandId);

    expect(types(await outboxRows(task.id))).toEqual(["TaskCompleted", "TaskOccurrenceClosed"]);
  });

  it("reopening writes TaskCompletionReverted and TaskOccurrenceReopened", async () => {
    const task = await createTask({ title: "Rettifica con evento" });

    await command(task.id, "complete");
    await reopenTask(task.id);

    const rows = await outboxRows(task.id);
    expect(types(rows)).toEqual([
      "TaskCompleted",
      "TaskCompletionReverted",
      "TaskOccurrenceClosed",
      "TaskOccurrenceReopened",
    ]);

    const completed = typeOf(rows, "TaskCompleted");
    const reverted = typeOf(rows, "TaskCompletionReverted");
    const reopened = typeOf(rows, "TaskOccurrenceReopened");

    expect(reverted).toMatchObject({
      aggregate_type: "task",
      aggregate_id: task.id,
      status: "pending",
    });
    expect(reverted.payload.completionId).toBe(completed.payload.completionId);
    expect(reopened.payload).toMatchObject({
      taskId: task.id,
      seriesId: task.id,
      occurrenceId: completed.payload.occurrenceId,
      status: "open",
    });

    const rectification = await rectificationRow(reverted.payload.completionId ?? "");
    expect(rectification?.id).toBe(reverted.payload.rectificationId);
  });

  it("start writes no event and skip writes one TaskOccurrenceClosed", async () => {
    const started = await createTask({ title: "Solo in corso" });
    const skipped = await createTask({ title: "Solo saltato" });

    await command(started.id, "start");
    await command(skipped.id, "skip");

    expect(await outboxRows(started.id)).toHaveLength(0);

    const rows = await outboxRows(skipped.id);
    expect(types(rows)).toEqual(["TaskOccurrenceClosed"]);
    expect(rows[0]?.payload).toMatchObject({
      taskId: skipped.id,
      seriesId: skipped.id,
      status: "skipped",
    });
  });

  it("a failing transaction leaves no outbox row and keeps the occurrence open", async () => {
    const task = await createTask({ title: "Transazione annullata" });

    const tasks = createTaskModule({
      db: handle.db,
      clock: systemClock,
      ids: newId,
      spacePort: { get: async () => null },
      defaultTimeZone: config.OWNER_TIME_ZONE,
      outbox: createTaskEventOutbox(),
    });

    await expect(
      handle.db.transaction(async (tx) => {
        const result = await tasks.commands.complete({ taskId: task.id }, tx);
        expect(result.ok).toBe(true);
        throw new Error("rollback del test");
      }),
    ).rejects.toThrow("rollback del test");

    expect(await outboxRows(task.id)).toHaveLength(0);
    expect((await readTask(task.id)).status).toBe("open");
  });
});
