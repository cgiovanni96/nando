import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { Clock } from "@nando/kernel";

import { clampLimit, decodeIdCursor, encodeCursor } from "../db/cursor";
import type { InboxCursor, InboxItem } from "../space/domain";
import type { InboxSourceQuery } from "../space/ports";
import { decodeBoardCursor, encodeBoardCursor } from "./board-cursor";
import { BOARD_DONE_DAYS } from "./domain";
import type {
  AgendaEntry,
  BoardEntry,
  BoardHorizon,
  BoardStatus,
  Task,
  TaskHistoryEntry,
  TaskStatus,
} from "./domain";
import { findTaskIncludingDeleted, taskViewColumns, toTask } from "./mapper";
import type { TaskDatabase } from "./ports";
import { scheduleDueDate, scheduleStartDate, temporalState } from "./schedule";
import type { LocalDate } from "./schedule";
import { task, taskCompletion, taskOccurrence, taskRectification } from "./schema";

export type TaskQueryDeps = {
  db: TaskDatabase;
  clock: Clock;
};

export type TaskListState = "active" | "deleted";

export type ListTasksFilter = {
  /** `null` filtra l'Inbox; `undefined` non filtra. */
  spaceId?: string | null;
  status?: TaskStatus;
  /** `true` tiene solo i task con uno Schedule, `false` solo quelli senza; `undefined` non filtra. */
  scheduled?: boolean;
  /** `active` esclude i cancellati, `deleted` mostra solo quelli in grazia. */
  state?: TaskListState;
  cursor?: string | null;
  limit?: number;
};

/** Intervallo di giorni locali dell'agenda, estremi inclusi. */
export type AgendaFilter = {
  from: LocalDate;
  to: LocalDate;
  /** Restituisce anche le occorrenze già scadute ora, qualunque sia la data. */
  includeOverdue?: boolean;
  /** Restituisce anche le occorrenze chiuse (`completed`, `skipped`, `cancelled`). */
  includeClosed?: boolean;
  cursor?: string | null;
  limit?: number;
};

/**
 * Una colonna della board per volta, filtrata per Space e orizzonte di
 * scadenza. `spaceId` assente non filtra; `horizon` assente non filtra.
 */
export type BoardFilter = {
  status: BoardStatus;
  spaceId?: string;
  horizon?: BoardHorizon;
  cursor?: string | null;
  limit?: number;
};

/** Tipo che questa sorgente dichiara nell'Inbox: uno solo, i task. */
const INBOX_ENTITY_TYPE = "task";

/** Occorrenze attive, `open` e `in_progress`: le uniche che l'agenda mostra di default. */
const ACTIVE_STATUSES = ["open", "in_progress"] as const;

/** Occorrenze chiuse: tornano solo con `includeClosed`. */
const CLOSED_STATUSES = ["completed", "skipped", "cancelled"] as const;

export function createTaskQueries({ db, clock }: TaskQueryDeps) {
  return {
    /**
     * Lettura per id: dentro la finestra di grazia il task resta interrogabile,
     * con `deletedAt` valorizzato. Le viste usano invece `list`, che lo esclude.
     * Restituisce un'occorrenza: quella di `occurrenceId`; senza, la più antica
     * tra `open` e `in_progress` per `recurrenceAt` e poi id e, se non ce n'è
     * nessuna aperta, la più recente (la regola di `findTask`).
     */
    async get(taskId: string, occurrenceId?: string): Promise<Task | null> {
      return findTaskIncludingDeleted(db, taskId, occurrenceId);
    },

    /**
     * Storico dell'occorrenza, dal più recente: completamenti, riaperture
     * (rettifiche) e chiusura per skip o cancel. Niente si cancella: una
     * riapertura si aggiunge accanto al completamento che annulla.
     * Legge l'occorrenza scelta da `get` e nulla di quanto appartiene alle
     * altre. `null` se il task o l'occorrenza non esiste.
     */
    async history(taskId: string, occurrenceId?: string): Promise<TaskHistoryEntry[] | null> {
      const occurrence = await findTaskIncludingDeleted(db, taskId, occurrenceId);
      if (!occurrence) return null;

      const [closure] = await db
        .select({ closedAt: taskOccurrence.closedAt })
        .from(taskOccurrence)
        .where(eq(taskOccurrence.id, occurrence.occurrenceId))
        .limit(1);

      const rows = await db
        .select({
          completionId: taskCompletion.id,
          occurredAt: taskCompletion.occurredAt,
          rectifiedAt: taskRectification.createdAt,
        })
        .from(taskCompletion)
        .leftJoin(taskRectification, eq(taskRectification.completionId, taskCompletion.id))
        .where(eq(taskCompletion.occurrenceId, occurrence.occurrenceId));

      const entries: TaskHistoryEntry[] = rows.flatMap((row) => {
        const completed: TaskHistoryEntry = { kind: "completed", at: row.occurredAt };
        return row.rectifiedAt
          ? [completed, { kind: "reopened", at: row.rectifiedAt }]
          : [completed];
      });

      if (
        (occurrence.status === "skipped" || occurrence.status === "cancelled") &&
        closure?.closedAt
      ) {
        entries.push({ kind: occurrence.status, at: closure.closedAt });
      }

      return entries.sort((a, b) => b.at.getTime() - a.at.getTime());
    },

    /**
     * Elenco dei task: un elemento per occorrenza, non per task, così una serie
     * mostra ciascuna delle sue. `state: "deleted"` tiene solo i task in
     * finestra di grazia, quello attivo li esclude; gli altri filtri valgono
     * sull'occorrenza. Cursore keyset sull'id dell'occorrenza, discendente.
     */
    async list(
      filter: ListTasksFilter = {},
    ): Promise<{ items: Task[]; nextCursor: string | null }> {
      const limit = clampLimit(filter.limit);
      const conditions: SQL[] = [
        filter.state === "deleted" ? isNotNull(task.deletedAt) : isNull(task.deletedAt),
      ];

      if (filter.spaceId === null) {
        conditions.push(isNull(task.spaceId));
      } else if (filter.spaceId) {
        conditions.push(eq(task.spaceId, filter.spaceId));
      }

      if (filter.status) {
        conditions.push(eq(taskOccurrence.status, filter.status));
      }

      if (filter.scheduled === true) {
        conditions.push(
          sql`(${taskOccurrence.endDate} is not null or ${taskOccurrence.endAt} is not null)`,
        );
      } else if (filter.scheduled === false) {
        conditions.push(
          sql`(${taskOccurrence.endDate} is null and ${taskOccurrence.endAt} is null)`,
        );
      }

      if (filter.cursor) {
        const cursorId = decodeIdCursor(filter.cursor);

        if (cursorId) {
          conditions.push(lt(taskOccurrence.id, cursorId));
        }
      }

      const rows = await db
        .select(taskViewColumns)
        .from(task)
        .innerJoin(taskOccurrence, eq(taskOccurrence.taskId, task.id))
        .where(and(...conditions))
        .orderBy(desc(taskOccurrence.id))
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const items = hasMore ? rows.slice(0, limit) : rows;
      const last = items.at(-1);

      return {
        items: items.map(toTask),
        nextCursor: hasMore && last ? encodeCursor({ id: last.occurrenceId }) : null,
      };
    },

    /**
     * Agenda: le occorrenze con uno Schedule che toccano l'intervallo di giorni
     * locali, più quelle scadute ora se richiesto. Di default solo le occorrenze
     * attive; con `includeClosed` anche le chiuse. L'estensione per scadenza
     * vale solo per le occorrenze attive. Ogni giorno si valuta nella timezone
     * del Task; l'ordine è per id dell'occorrenza, come `list`.
     */
    async agenda(
      filter: AgendaFilter,
    ): Promise<{ items: AgendaEntry[]; nextCursor: string | null }> {
      const now = clock.now();
      const nowIso = now.toISOString();
      const limit = clampLimit(filter.limit);

      // Giorni locali dell'occorrenza: per un all-day sono già date locali, per
      // un timed si converte l'istante nella timezone del Task.
      const localDue = sql`case when ${taskOccurrence.allDay} then ${taskOccurrence.endDate} else (${taskOccurrence.endAt} at time zone ${task.timeZone})::date end`;
      const localStart = sql`case when ${taskOccurrence.allDay} then coalesce(${taskOccurrence.startDate}, ${taskOccurrence.endDate}) else (coalesce(${taskOccurrence.startAt}, ${taskOccurrence.endAt}) at time zone ${task.timeZone})::date end`;
      const inRange = sql`${localStart} <= ${filter.to}::date and ${localDue} >= ${filter.from}::date`;
      const overdue = sql`((${taskOccurrence.allDay} and ${taskOccurrence.endDate} < (${nowIso}::timestamptz at time zone ${task.timeZone})::date) or (not ${taskOccurrence.allDay} and ${taskOccurrence.endAt} < ${nowIso}::timestamptz))`;
      const statuses = filter.includeClosed
        ? [...ACTIVE_STATUSES, ...CLOSED_STATUSES]
        : [...ACTIVE_STATUSES];
      // L'estensione per scadenza copre le sole occorrenze attive: una chiusa
      // fuori dall'intervallo non torna mai, nemmeno con entrambi i flag.
      const range = filter.includeOverdue
        ? or(inRange, and(inArray(taskOccurrence.status, [...ACTIVE_STATUSES]), overdue))
        : inRange;

      const conditions: (SQL | undefined)[] = [
        isNull(task.deletedAt),
        inArray(taskOccurrence.status, statuses),
        sql`(${taskOccurrence.endDate} is not null or ${taskOccurrence.endAt} is not null)`,
        range,
      ];

      if (filter.cursor) {
        const cursorId = decodeIdCursor(filter.cursor);

        if (cursorId) {
          conditions.push(gt(taskOccurrence.id, cursorId));
        }
      }

      const rows = await db
        .select(taskViewColumns)
        .from(task)
        .innerJoin(taskOccurrence, eq(taskOccurrence.taskId, task.id))
        .where(and(...conditions))
        .orderBy(asc(taskOccurrence.id))
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const last = page.at(-1);
      const items = page
        .map((row) => toAgendaEntry(toTask(row), now))
        .filter((entry): entry is AgendaEntry => entry !== null);

      return {
        items,
        nextCursor: hasMore && last ? encodeCursor({ id: last.occurrenceId }) : null,
      };
    },

    /**
     * Una colonna della board per volta: un'occorrenza per elemento, presa dai
     * task di uno stato (`open`, `in_progress` o `completed`), filtrati per
     * Space e orizzonte di scadenza. Gli aperti sono ordinati per giorno locale
     * di scadenza (`dueKey`), i completati per completamento più recente e
     * limitati agli ultimi `BOARD_DONE_DAYS` giorni; a parità di chiave rompe
     * l'id dell'occorrenza. Un orizzonte attivo nasconde le occorrenze senza
     * data e quelle che scadono dopo il giorno locale oggi + (orizzonte − 1); le
     * occorrenze scadute restano. Cursore keyset opaco sull'id dell'occorrenza,
     * ignorato se invalido.
     *
     * Nella colonna Da fare una serie mostra solo l'ultimo ritardo, con il
     * conteggio delle `open` precedenti, e la prima occorrenza non scaduta
     * (ADR-0029). Le `in_progress` stanno tutte nella loro colonna.
     */
    async board(filter: BoardFilter): Promise<{ items: BoardEntry[]; nextCursor: string | null }> {
      const now = clock.now();
      const nowIso = now.toISOString();
      const limit = clampLimit(filter.limit);

      // Giorno locale di scadenza: per un all-day è già una data locale, per un
      // timed si converte l'istante nella timezone del Task.
      const localDue = sql`case when ${taskOccurrence.allDay} then ${taskOccurrence.endDate} else (${taskOccurrence.endAt} at time zone ${task.timeZone})::date end`;
      const localToday = sql`(${nowIso}::timestamptz at time zone ${task.timeZone})::date`;
      // Chiave di ordinamento degli aperti: fine del giorno locale per un
      // all-day, l'istante di scadenza per un timed, null senza Schedule.
      const dueKey = sql<
        Date | string | null
      >`case when ${taskOccurrence.allDay} then ((${taskOccurrence.endDate} + 1)::timestamp at time zone ${task.timeZone}) when ${taskOccurrence.endAt} is not null then ${taskOccurrence.endAt} else null end`;
      // Ultimo completamento dell'occorrenza; null se non è mai stata completata.
      const completedAt = sql<
        Date | string | null
      >`(select max(${taskCompletion.occurredAt}) from ${taskCompletion} where ${taskCompletion.occurrenceId} = ${taskOccurrence.id})`;

      // Serie nella colonna Da fare (ADR-0029): la stessa scadenza e lo stesso
      // ritardo, letti sulle occorrenze `open` della stessa serie (`so`, del
      // Task `st`), anche dopo uno split. Si scrivono in SQL perché la
      // sottoquery correlata usa alias propri.
      const overdue = sql`((${taskOccurrence.allDay} and ${taskOccurrence.endDate} < (${nowIso}::timestamptz at time zone ${task.timeZone})::date) or (not ${taskOccurrence.allDay} and ${taskOccurrence.endAt} < ${nowIso}::timestamptz))`;
      const siblingDueKey = sql`(case when so.all_day then ((so.end_date + 1)::timestamp at time zone st.time_zone) else so.end_at end)`;
      const siblingOverdue = sql`((so.all_day and so.end_date < (${nowIso}::timestamptz at time zone st.time_zone)::date) or (not so.all_day and so.end_at < ${nowIso}::timestamptz))`;
      const openSiblings = sql`from task_occurrence so join task st on st.id = so.task_id where st.series_id = ${task.seriesId} and st.deleted_at is null and so.status = 'open' and so.id <> ${taskOccurrence.id} and (so.end_date is not null or so.end_at is not null)`;
      // Occorrenze `open` della stessa serie con scadenza precedente: quelle che
      // «Salta le precedenti» chiuderebbe. Conta solo su un ritardo.
      const earlierOpenCount = sql<number>`(case when ${taskOccurrence.status} = 'open' and ${overdue} then (select count(*)::int ${openSiblings} and ${siblingDueKey} < ${dueKey}) else 0 end)`;

      const conditions: SQL[] = [isNull(task.deletedAt), eq(taskOccurrence.status, filter.status)];

      if (filter.status === "open") {
        // Per serie restano l'ultimo ritardo e la prima occorrenza non scaduta:
        // gli altri ritardi stanno nel conteggio dell'ultimo, le future nel
        // calendario. A parità di scadenza decide l'id dell'occorrenza.
        conditions.push(
          sql`not (${dueKey} is not null and ((${overdue} and exists (select 1 ${openSiblings} and ${siblingOverdue} and (${siblingDueKey} > ${dueKey} or (${siblingDueKey} = ${dueKey} and so.id > ${taskOccurrence.id})))) or (not ${overdue} and exists (select 1 ${openSiblings} and not ${siblingOverdue} and (${siblingDueKey} < ${dueKey} or (${siblingDueKey} = ${dueKey} and so.id < ${taskOccurrence.id}))))))`,
        );
      }

      if (filter.spaceId) {
        conditions.push(eq(task.spaceId, filter.spaceId));
      }

      if (filter.horizon) {
        conditions.push(
          sql`${localDue} is not null and ${localDue} <= ${localToday} + ${filter.horizon - 1}::int`,
        );
      }

      if (filter.status === "completed") {
        conditions.push(
          sql`${completedAt} >= (${nowIso}::timestamptz - (${BOARD_DONE_DAYS}::int * interval '1 day'))`,
        );
      }

      if (filter.cursor) {
        const cursor = decodeBoardCursor(filter.cursor);

        if (cursor) {
          if (filter.status === "completed") {
            conditions.push(
              sql`(${completedAt} < ${cursor.key}::timestamptz or (${completedAt} = ${cursor.key}::timestamptz and ${taskOccurrence.id} > ${cursor.id}))`,
            );
          } else if (cursor.key === null) {
            conditions.push(sql`${dueKey} is null and ${taskOccurrence.id} > ${cursor.id}`);
          } else {
            conditions.push(
              sql`(${dueKey} > ${cursor.key}::timestamptz or (${dueKey} = ${cursor.key}::timestamptz and ${taskOccurrence.id} > ${cursor.id}) or ${dueKey} is null)`,
            );
          }
        }
      }

      const order =
        filter.status === "completed"
          ? [desc(completedAt), asc(taskOccurrence.id)]
          : [sql`${dueKey} asc nulls last`, asc(taskOccurrence.id)];

      const rows = await db
        .select({
          ...taskViewColumns,
          dueKey: dueKey.as<Date | string | null>("due_key"),
          completedAt: completedAt.as<Date | string | null>("completed_at"),
          earlierOpenCount: earlierOpenCount.as<number>("earlier_open_count"),
        })
        .from(task)
        .innerJoin(taskOccurrence, eq(taskOccurrence.taskId, task.id))
        .where(and(...conditions))
        .orderBy(...order)
        .limit(limit + 1);

      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const last = page.at(-1);
      const items = page.map((row) => {
        const view = toTask(row);
        const schedule = view.schedule;
        const completed = row.completedAt;

        return {
          ...view,
          dueDate: schedule ? scheduleDueDate(schedule) : null,
          temporalState: schedule ? temporalState(schedule, view.status, now) : null,
          completedAt:
            view.status === "completed" && completed !== null ? new Date(completed) : null,
          earlierOpenCount: Number(row.earlierOpenCount),
        };
      });

      let nextCursor: string | null = null;
      if (hasMore && last) {
        const key = filter.status === "completed" ? last.completedAt : last.dueKey;
        nextCursor = encodeBoardCursor({
          key: key === null ? null : new Date(key).toISOString(),
          id: last.occurrenceId,
        });
      }

      return { items, nextCursor };
    },

    /**
     * Sorgente dell'Inbox: i task senza Space, non cancellati, nello stesso
     * ordine del merge (`updatedAt` discendente, tipo e id ascendenti) così il
     * cursore composto riprende esattamente dopo l'ultimo elemento letto.
     */
    async listUnassigned({ cursor, limit }: InboxSourceQuery): Promise<readonly InboxItem[]> {
      const conditions: SQL[] = [isNull(task.deletedAt), isNull(task.spaceId)];

      const cursorCondition = inboxCursorCondition(cursor);
      if (cursorCondition) conditions.push(cursorCondition);

      const rows = await db
        .select({ id: task.id, title: task.title, updatedAt: task.updatedAt })
        .from(task)
        .where(and(...conditions))
        .orderBy(desc(task.updatedAt), asc(task.id))
        .limit(limit);

      return rows.map((row) => ({
        entityType: INBOX_ENTITY_TYPE,
        id: row.id,
        title: row.title,
        updatedAt: row.updatedAt,
      }));
    },
  };
}

/** Voce d'agenda dalla vista piatta; `null` senza Schedule. */
function toAgendaEntry(view: Task, now: Date): AgendaEntry | null {
  const schedule = view.schedule;
  if (!schedule) return null;

  return {
    ...view,
    schedule,
    temporalState: temporalState(schedule, view.status, now),
    dueDate: scheduleDueDate(schedule),
    startDate: scheduleStartDate(schedule),
  };
}

/**
 * Ripresa dopo il cursore composto dell'Inbox.
 *
 * Il tipo della sorgente è noto, quindi il confronto si decide qui: se il
 * cursore ha un tipo minore, tutti i task con lo stesso `updatedAt` vengono
 * dopo; se è maggiore, nessuno; se è uguale, si riprende per id.
 */
function inboxCursorCondition(cursor: InboxCursor | null): SQL | undefined {
  if (!cursor) return undefined;

  const updatedAt = new Date(cursor.updatedAt);

  if (cursor.entityType > INBOX_ENTITY_TYPE) {
    return lt(task.updatedAt, updatedAt);
  }

  if (cursor.entityType < INBOX_ENTITY_TYPE) {
    return lte(task.updatedAt, updatedAt);
  }

  return or(
    lt(task.updatedAt, updatedAt),
    and(eq(task.updatedAt, updatedAt), gt(task.id, cursor.id)),
  );
}

export type TaskQueries = ReturnType<typeof createTaskQueries>;
