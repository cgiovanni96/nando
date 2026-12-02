import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";

import type { Task, TaskStatus } from "./domain";
import type { Schedule } from "./schedule";
import type { TaskCommandDb } from "./ports";
import { task, taskOccurrence } from "./schema";
import { isFirstOccurrence } from "./series";

/** Stato di un'occorrenza ancora aperta: la lettura preferisce queste righe. */
const ACTIVE_STATUSES = ["open", "in_progress"] as const satisfies readonly TaskStatus[];

/** Colonne della vista piatta usata da comandi e query; `toTask` le compone. */
export const taskViewColumns = {
  id: task.id,
  occurrenceId: taskOccurrence.id,
  seriesId: task.seriesId,
  recurrenceRule: task.recurrenceRule,
  endedAt: task.endedAt,
  title: task.title,
  status: taskOccurrence.status,
  isException: taskOccurrence.isException,
  recurrenceAt: taskOccurrence.recurrenceAt,
  anchorAllDay: task.anchorAllDay,
  anchorStartDate: task.anchorStartDate,
  anchorEndDate: task.anchorEndDate,
  anchorStartAt: task.anchorStartAt,
  anchorEndAt: task.anchorEndAt,
  timeZone: task.timeZone,
  allDay: taskOccurrence.allDay,
  startDate: taskOccurrence.startDate,
  endDate: taskOccurrence.endDate,
  startAt: taskOccurrence.startAt,
  endAt: taskOccurrence.endAt,
  spaceId: task.spaceId,
  reminderMode: task.reminderMode,
  reminderOffsetMinutes: task.reminderOffsetMinutes,
  version: task.version,
  createdAt: task.createdAt,
  updatedAt: task.updatedAt,
  deletedAt: task.deletedAt,
};

export type TaskViewRow = {
  id: string;
  occurrenceId: string;
  seriesId: string;
  recurrenceRule: string | null;
  endedAt: Date | null;
  title: string;
  status: Task["status"];
  isException: boolean;
  recurrenceAt: Date | null;
  anchorAllDay: boolean | null;
  anchorStartDate: string | null;
  anchorEndDate: string | null;
  anchorStartAt: Date | null;
  anchorEndAt: Date | null;
  timeZone: string;
  allDay: boolean;
  startDate: string | null;
  endDate: string | null;
  startAt: Date | null;
  endAt: Date | null;
  spaceId: string | null;
  reminderMode: Task["reminderMode"];
  reminderOffsetMinutes: number | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
};

/** Le sole colonne che rappresentano uno Schedule, prelevabili da una riga. */
export type ScheduleColumnsRow = Pick<
  TaskViewRow,
  "allDay" | "startDate" | "endDate" | "startAt" | "endAt" | "timeZone"
>;

/** Ricompone lo Schedule dalle colonne tipizzate; il check del database garantisce la forma. */
export function scheduleFromRow(row: ScheduleColumnsRow): Schedule | null {
  if (row.allDay && row.endDate) {
    return { allDay: true, from: row.startDate, to: row.endDate, timeZone: row.timeZone };
  }
  if (!row.allDay && row.endAt) {
    return { allDay: false, from: row.startAt, to: row.endAt, timeZone: row.timeZone };
  }
  return null;
}

/** Colonne dell'occorrenza che rappresentano uno Schedule, o nessuno. */
export function scheduleColumns(schedule: Schedule | null) {
  if (!schedule) {
    return { allDay: false, startDate: null, endDate: null, startAt: null, endAt: null };
  }
  return schedule.allDay
    ? { allDay: true, startDate: schedule.from, endDate: schedule.to, startAt: null, endAt: null }
    : { allDay: false, startDate: null, endDate: null, startAt: schedule.from, endAt: schedule.to };
}

/** Colonne dell'ancora sul Task (NAS-165), o tutte nulle per un task una tantum. */
export function anchorColumns(schedule: Schedule | null) {
  if (!schedule) {
    return {
      anchorAllDay: null,
      anchorStartDate: null,
      anchorEndDate: null,
      anchorStartAt: null,
      anchorEndAt: null,
    };
  }

  const columns = scheduleColumns(schedule);
  return {
    anchorAllDay: columns.allDay,
    anchorStartDate: columns.startDate,
    anchorEndDate: columns.endDate,
    anchorStartAt: columns.startAt,
    anchorEndAt: columns.endAt,
  };
}

/** Riga del Task con le colonne dell'ancora. */
export type AnchorColumnsRow = {
  anchorAllDay: boolean | null;
  anchorStartDate: string | null;
  anchorEndDate: string | null;
  anchorStartAt: Date | null;
  anchorEndAt: Date | null;
  timeZone: string;
};

/** Ricompone l'ancora della serie dalle colonne del Task; `null` se manca. */
export function anchorFromRow(row: AnchorColumnsRow): Schedule | null {
  if (row.anchorAllDay === null) return null;

  return scheduleFromRow({
    allDay: row.anchorAllDay,
    startDate: row.anchorStartDate,
    endDate: row.anchorEndDate,
    startAt: row.anchorStartAt,
    endAt: row.anchorEndAt,
    timeZone: row.timeZone,
  });
}

export function toTask(row: TaskViewRow): Task {
  const anchor = row.recurrenceRule === null ? null : anchorFromRow(row);

  return {
    id: row.id,
    occurrenceId: row.occurrenceId,
    seriesId: row.seriesId,
    recurrenceRule: row.recurrenceRule,
    endedAt: row.endedAt,
    title: row.title,
    status: row.status,
    isException: row.isException,
    isFirstOccurrence:
      anchor !== null && row.recurrenceAt !== null && isFirstOccurrence(anchor, row.recurrenceAt),
    schedule: scheduleFromRow(row),
    timeZone: row.timeZone,
    spaceId: row.spaceId,
    reminderMode: row.reminderMode,
    reminderOffsetMinutes: row.reminderOffsetMinutes,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}

/**
 * Legge il task e una sua occorrenza. Con `occurrenceId` quella riga, o `null`
 * se non appartiene al task. Senza, la prima occorrenza aperta (`open` o
 * `in_progress`) per `recurrenceAt` e id; se non ce ne sono, l'ultima.
 */
async function selectTask(
  db: TaskCommandDb,
  taskId: string,
  includeDeleted: boolean,
  occurrenceId?: string,
): Promise<Task | null> {
  const conditions = includeDeleted
    ? [eq(task.id, taskId)]
    : [eq(task.id, taskId), isNull(task.deletedAt)];

  const select = () =>
    db
      .select(taskViewColumns)
      .from(task)
      .innerJoin(taskOccurrence, eq(taskOccurrence.taskId, task.id));

  if (occurrenceId !== undefined) {
    const [row] = await select()
      .where(and(...conditions, eq(taskOccurrence.id, occurrenceId)))
      .limit(1);

    return row ? toTask(row) : null;
  }

  const [active] = await select()
    .where(and(...conditions, inArray(taskOccurrence.status, [...ACTIVE_STATUSES])))
    .orderBy(asc(taskOccurrence.recurrenceAt), asc(taskOccurrence.id))
    .limit(1);

  if (active) return toTask(active);

  const [latest] = await select()
    .where(and(...conditions))
    .orderBy(desc(taskOccurrence.recurrenceAt), asc(taskOccurrence.id))
    .limit(1);

  return latest ? toTask(latest) : null;
}

/**
 * Legge il task attivo con una sua occorrenza, escludendo i soft-deleted.
 * L'occorrenza si sceglie come in `selectTask`.
 */
export async function findTask(
  db: TaskCommandDb,
  taskId: string,
  occurrenceId?: string,
): Promise<Task | null> {
  return selectTask(db, taskId, false, occurrenceId);
}

/**
 * Legge il task anche dentro la finestra di grazia: la deletion nasconde dalle
 * viste, non dai dati (ADR-0011). Serve a `delete`, `restore` e alla lettura
 * per id, che deve rendere il task interrogabile.
 */
export async function findTaskIncludingDeleted(
  db: TaskCommandDb,
  taskId: string,
  occurrenceId?: string,
): Promise<Task | null> {
  return selectTask(db, taskId, true, occurrenceId);
}
