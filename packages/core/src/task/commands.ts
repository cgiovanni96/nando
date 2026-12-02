import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import type { Clock, DomainError, Result } from "@nando/kernel";
import { err, ok } from "@nando/kernel";

import {
  normalizeTaskTitle,
  reopenViolation,
  restoreViolation,
  spaceViolation,
  TASK_STATUS_TARGETS,
  titleViolation,
  transitionViolation,
  type Task,
  type TaskStatus,
} from "./domain";
import { materializeSeries } from "./materialize";
import { findTask, findTaskIncludingDeleted, scheduleColumns, scheduleFromRow } from "./mapper";
import type { TaskCommandDb, TaskDatabase, TaskEventOutbox, TaskSpacePort } from "./ports";
import { parseRecurrenceRule, serializeRecurrenceRule, type RecurrenceRule } from "./recurrence";
import { buildSchedule, type Schedule, type ScheduleInput } from "./schedule";
import {
  occurrenceInstant,
  occurrencesToCancelOnRuleRemoval,
  occurrencesToCancelOnSeriesCancel,
} from "./series";
import { task, taskCompletion, taskOccurrence, taskRectification } from "./schema";

export type TaskCommandDeps = {
  db: TaskDatabase;
  clock: Clock;
  ids: () => string;
  spacePort: TaskSpacePort;
  /** Timezone IANA dei nuovi task: `OWNER_TIME_ZONE` (ADR-0004). */
  defaultTimeZone: string;
  /** Outbox degli eventi del modulo (ADR-0029): scrive nella transazione del comando. */
  outbox: TaskEventOutbox;
};

export type CreateTaskInput = {
  title: string;
  spaceId: string | null;
  schedule: ScheduleInput | null;
  /** RRULE serializzata; `null` o assente per un task una tantum. */
  recurrenceRule?: string | null;
};

export type UpdateTaskInput = {
  taskId: string;
  /** Occorrenza da modificare; obbligatoria su una serie o con più occorrenze. */
  occurrenceId?: string;
  expectedVersion: number;
  title: string;
  spaceId: string | null;
  schedule: ScheduleInput | null;
};

export type TaskIdInput = {
  taskId: string;
  /** Occorrenza indirizzata; obbligatoria su una serie o con più occorrenze. */
  occurrenceId?: string;
};

export type MoveTaskInput = {
  taskId: string;
  spaceId: string | null;
};

export type SetRecurrenceInput = {
  taskId: string;
  recurrenceRule: string;
};

/** Occorrenza letta insieme ai dati del Task che la contengono. */
type OccurrenceRecord = {
  id: string;
  status: TaskStatus;
  activityId: string | null;
  recurrenceAt: Date | null;
  closedAt: Date | null;
  allDay: boolean;
  startDate: string | null;
  endDate: string | null;
  startAt: Date | null;
  endAt: Date | null;
  timeZone: string;
};

/** Task e occorrenze, come li vede un comando dentro la sua transazione. */
type OccurrenceSet = {
  seriesId: string;
  recurrenceRule: string | null;
  endedAt: Date | null;
  spaceId: string | null;
  version: number;
  rows: OccurrenceRecord[];
};

type TransitionEffect = (
  conn: TaskCommandDb,
  occurrence: { id: string; activityId: string | null },
  now: Date,
  task: Task,
) => Promise<Result<Partial<typeof taskOccurrence.$inferInsert>>>;

type TransitionOptions = {
  violation?: (from: TaskStatus) => DomainError | null;
  effect?: TransitionEffect;
};

/** Colonne dell'occorrenza prelevate dai comandi, con la timezone del Task. */
const occurrenceColumns = {
  id: taskOccurrence.id,
  status: taskOccurrence.status,
  activityId: taskOccurrence.activityId,
  recurrenceAt: taskOccurrence.recurrenceAt,
  closedAt: taskOccurrence.closedAt,
  allDay: taskOccurrence.allDay,
  startDate: taskOccurrence.startDate,
  endDate: taskOccurrence.endDate,
  startAt: taskOccurrence.startAt,
  endAt: taskOccurrence.endAt,
  timeZone: task.timeZone,
};

function notFound(): DomainError {
  return { code: "not_found", message: "Task non trovato." };
}

function internalError(): DomainError {
  return { code: "internal_error", message: "Errore interno." };
}

function versionConflict(currentVersion: number): DomainError {
  return {
    code: "version_conflict",
    message: "Il task è stato modificato nel frattempo.",
    details: { currentVersion },
  };
}

/**
 * Il comando deve indicare l'occorrenza quando il task è una serie o ne ha più
 * di una: senza indirizzo non c'è una riga da modificare.
 */
function occurrenceRequired(): DomainError {
  return { code: "validation_error", message: "Indica l'occorrenza." };
}

function scheduleKey(schedule: Schedule | null): string {
  if (!schedule) return "none";

  const from = schedule.from instanceof Date ? schedule.from.toISOString() : schedule.from;
  const to = schedule.to instanceof Date ? schedule.to.toISOString() : schedule.to;
  return [schedule.allDay, from, to, schedule.timeZone].join("|");
}

function sameSchedule(left: Schedule | null, right: Schedule | null): boolean {
  return scheduleKey(left) === scheduleKey(right);
}

async function spaceError(
  spacePort: TaskSpacePort,
  spaceId: string | null,
): Promise<DomainError | null> {
  if (spaceId === null) return null;
  return spaceViolation(await spacePort.get(spaceId));
}

async function runInTransaction<T>(
  db: TaskDatabase,
  tx: TaskCommandDb | undefined,
  fn: (conn: TaskCommandDb) => Promise<T>,
): Promise<T> {
  if (tx) return fn(tx);
  return db.transaction((inner) => fn(inner));
}

/** Legge il Task con tutte le sue occorrenze, nell'ordine della regola. */
async function loadOccurrences(conn: TaskCommandDb, taskId: string): Promise<OccurrenceSet | null> {
  const rows = await conn
    .select({
      ...occurrenceColumns,
      seriesId: task.seriesId,
      recurrenceRule: task.recurrenceRule,
      endedAt: task.endedAt,
      spaceId: task.spaceId,
      version: task.version,
    })
    .from(task)
    .innerJoin(taskOccurrence, eq(taskOccurrence.taskId, task.id))
    .where(eq(task.id, taskId))
    .orderBy(asc(taskOccurrence.recurrenceAt), asc(taskOccurrence.id));

  const [first] = rows;
  if (!first) return null;

  return {
    seriesId: first.seriesId,
    recurrenceRule: first.recurrenceRule,
    endedAt: first.endedAt,
    spaceId: first.spaceId,
    version: first.version,
    rows: rows.map((row) => ({
      id: row.id,
      status: row.status,
      activityId: row.activityId,
      recurrenceAt: row.recurrenceAt,
      closedAt: row.closedAt,
      allDay: row.allDay,
      startDate: row.startDate,
      endDate: row.endDate,
      startAt: row.startAt,
      endAt: row.endAt,
      timeZone: row.timeZone,
    })),
  };
}

/** Task letto con lock di riga: i comandi di serie serializzano sulla riga del Task. */
type LockedTask = {
  seriesId: string;
  recurrenceRule: string | null;
  endedAt: Date | null;
  spaceId: string | null;
  version: number;
  deletedAt: Date | null;
};

/**
 * Blocca la riga del Task prima di leggere le occorrenze e di scriverle: due
 * comandi di serie concorrenti si serializzano e un conflitto di versione non
 * può lasciare occorrenze cancellate dietro.
 */
async function lockTask(conn: TaskCommandDb, taskId: string): Promise<LockedTask | null> {
  const [row] = await conn
    .select({
      seriesId: task.seriesId,
      recurrenceRule: task.recurrenceRule,
      endedAt: task.endedAt,
      spaceId: task.spaceId,
      version: task.version,
      deletedAt: task.deletedAt,
    })
    .from(task)
    .where(eq(task.id, taskId))
    .for("update");

  return row ?? null;
}

/**
 * Risolve l'occorrenza indirizzata dal comando. Con `occurrenceId` deve
 * appartenere al task, altrimenti `not_found`. Senza, il task deve avere una
 * sola occorrenza e nessuna regola: una serie richiede l'indirizzo.
 */
function resolveOccurrence(set: OccurrenceSet, occurrenceId?: string): Result<OccurrenceRecord> {
  if (occurrenceId !== undefined) {
    const found = set.rows.find((row) => row.id === occurrenceId);
    return found ? ok(found) : err(notFound());
  }

  if (set.recurrenceRule !== null || set.rows.length > 1) return err(occurrenceRequired());

  const [only] = set.rows;
  return only ? ok(only) : err(notFound());
}

export function createTaskCommands({
  db,
  clock,
  ids,
  spacePort,
  defaultTimeZone,
  outbox,
}: TaskCommandDeps) {
  /**
   * Cambio di stato dell'occorrenza indirizzata. `effect` aggiunge le scritture
   * del comando (Completion, rettifica, data di chiusura, eventi) dentro la
   * stessa transazione e restituisce i campi extra dell'occorrenza.
   */
  async function transition(
    input: TaskIdInput,
    target: TaskStatus,
    tx?: TaskCommandDb,
    options: TransitionOptions = {},
  ): Promise<Result<Task>> {
    const now = clock.now();

    return runInTransaction(db, tx, async (conn) => {
      const set = await loadOccurrences(conn, input.taskId);
      if (!set) return err(notFound());

      const resolved = resolveOccurrence(set, input.occurrenceId);
      if (!resolved.ok) return resolved;

      // Lock della riga risolta: due comandi concorrenti (due tab, commandId
      // diversi) si serializzano e il secondo vede lo stato scritto dal primo,
      // così un completamento non si registra due volte.
      const [occurrence] = await conn
        .select({
          id: taskOccurrence.id,
          activityId: taskOccurrence.activityId,
        })
        .from(taskOccurrence)
        .where(eq(taskOccurrence.id, resolved.value.id))
        .for("update");

      if (!occurrence) return err(notFound());

      const current = await findTask(conn, input.taskId, occurrence.id);

      if (!current) return err(notFound());
      if (current.status === target) return ok(current);

      // ADR-0002: l'archivio rende read-only l'entità. Il controllo è qui,
      // dopo il no-op idempotente: un comando che non scrive non viola nulla.
      const invalidSpace = await spaceError(spacePort, current.spaceId);
      if (invalidSpace) return err(invalidSpace);

      const violation = (options.violation ?? ((from) => transitionViolation(from, target)))(
        current.status,
      );
      if (violation) return err(violation);

      const extra = options.effect ? await options.effect(conn, occurrence, now, current) : ok({});
      if (!extra.ok) return extra;

      const [updated] = await conn
        .update(taskOccurrence)
        .set({ ...extra.value, status: target, updatedAt: now })
        .where(eq(taskOccurrence.id, occurrence.id))
        .returning({ id: taskOccurrence.id });

      if (!updated) return err(notFound());

      await conn
        .update(task)
        .set({ version: current.version + 1, updatedAt: now })
        .where(eq(task.id, input.taskId));

      const view = await findTask(conn, input.taskId, occurrence.id);
      return view ? ok(view) : err(notFound());
    });
  }

  return {
    /**
     * Crea un task una tantum o, con una regola e uno Schedule, una serie.
     * L'ancora è la prima occorrenza; le altre si materializzano nella finestra.
     */
    async create(input: CreateTaskInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      const invalidTitle = titleViolation(input.title);
      if (invalidTitle) return err(invalidTitle);

      let rule: RecurrenceRule | null = null;
      if (input.recurrenceRule != null) {
        const parsed = parseRecurrenceRule(input.recurrenceRule);
        if (!parsed.ok) return parsed;

        // Senza Schedule la serie non ha un'ancora da cui generare.
        if (input.schedule === null) {
          return err({ code: "validation_error", message: "Una serie richiede uno Schedule." });
        }

        rule = parsed.value;
      }

      const content = input.schedule ? buildSchedule(input.schedule, defaultTimeZone) : ok(null);
      if (!content.ok) return content;

      const invalidSpace = await spaceError(spacePort, input.spaceId);
      if (invalidSpace) return err(invalidSpace);

      const title = normalizeTaskTitle(input.title);
      const serializedRule = rule ? serializeRecurrenceRule(rule) : null;
      const isSeries = rule !== null;
      const now = clock.now();
      const taskId = ids();
      const seriesId = taskId;

      return runInTransaction(db, tx, async (conn) => {
        const [created] = await conn
          .insert(task)
          .values({
            id: taskId,
            title,
            spaceId: input.spaceId,
            seriesId,
            recurrenceRule: serializedRule,
            timeZone: defaultTimeZone,
            version: 1,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          })
          .returning({ id: task.id });

        if (!created) return err(internalError());

        const occurrenceId = ids();
        const schedule = content.value;

        await conn.insert(taskOccurrence).values({
          id: occurrenceId,
          taskId,
          status: "open",
          // L'ancora di una serie nasce dall'istante della regola.
          recurrenceAt: isSeries && schedule ? occurrenceInstant(schedule) : null,
          ...scheduleColumns(schedule),
          createdAt: now,
          updatedAt: now,
        });

        if (schedule) {
          await outbox.append(conn, {
            type: "TaskOccurrenceScheduled",
            taskId,
            seriesId,
            occurrenceId,
            schedule,
            occurredAt: now,
          });
        }

        if (isSeries) await materializeSeries(conn, { ids, outbox }, taskId, now);

        const view = await findTask(conn, taskId, occurrenceId);
        return view ? ok(view) : err(internalError());
      });
    },

    async update(input: UpdateTaskInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      const invalidTitle = titleViolation(input.title);
      if (invalidTitle) return err(invalidTitle);

      const invalidSpace = await spaceError(spacePort, input.spaceId);
      if (invalidSpace) return err(invalidSpace);

      const title = normalizeTaskTitle(input.title);
      const now = clock.now();

      return runInTransaction(db, tx, async (conn) => {
        const set = await loadOccurrences(conn, input.taskId);
        if (!set) return err(notFound());

        const resolved = resolveOccurrence(set, input.occurrenceId);
        if (!resolved.ok) return resolved;

        const current = await findTask(conn, input.taskId, resolved.value.id);

        if (!current) return err(notFound());
        if (current.version !== input.expectedVersion) {
          return err(versionConflict(current.version));
        }

        // Lo Schedule si valuta nella timezone del Task, letta qui; il titolo
        // è già stato validato prima della transazione.
        const content = input.schedule ? buildSchedule(input.schedule, current.timeZone) : ok(null);
        if (!content.ok) return content;

        // L'orario di una serie appartiene alla regola: si cambia con lo scope
        // di modifica, non da un comando su una sola occorrenza.
        const scheduleChanged = !sameSchedule(content.value, current.schedule);
        if (current.recurrenceRule !== null && scheduleChanged) {
          return err({
            code: "domain_rule_violation",
            message: "L'orario di una serie si cambia con lo scope di modifica.",
          });
        }

        const [updated] = await conn
          .update(task)
          .set({
            title,
            spaceId: input.spaceId,
            version: current.version + 1,
            updatedAt: now,
          })
          .where(
            and(
              eq(task.id, input.taskId),
              eq(task.version, input.expectedVersion),
              isNull(task.deletedAt),
            ),
          )
          .returning({ id: task.id });

        if (!updated) {
          const latest = await findTask(conn, input.taskId, resolved.value.id);
          return err(versionConflict(latest?.version ?? current.version));
        }

        if (scheduleChanged) {
          await conn
            .update(taskOccurrence)
            .set({ ...scheduleColumns(content.value), updatedAt: now })
            .where(eq(taskOccurrence.id, resolved.value.id));

          await outbox.append(conn, {
            type: "TaskOccurrenceRescheduled",
            taskId: input.taskId,
            seriesId: current.seriesId,
            occurrenceId: resolved.value.id,
            schedule: content.value,
            occurredAt: now,
          });
        }

        const view = await findTask(conn, input.taskId, resolved.value.id);
        return view ? ok(view) : err(notFound());
      });
    },

    async move(input: MoveTaskInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      const invalidSpace = await spaceError(spacePort, input.spaceId);
      if (invalidSpace) return err(invalidSpace);

      const now = clock.now();

      return runInTransaction(db, tx, async (conn) => {
        const current = await findTask(conn, input.taskId);

        if (!current) return err(notFound());
        if (current.spaceId === input.spaceId) return ok(current);

        const [updated] = await conn
          .update(task)
          .set({ spaceId: input.spaceId, version: current.version + 1, updatedAt: now })
          .where(
            and(
              eq(task.id, input.taskId),
              eq(task.version, current.version),
              isNull(task.deletedAt),
            ),
          )
          .returning({ id: task.id });

        if (!updated) {
          const latest = await findTask(conn, input.taskId);
          return err(versionConflict(latest?.version ?? current.version));
        }

        const view = await findTask(conn, input.taskId);
        return view ? ok(view) : err(notFound());
      });
    },

    /** open → in_progress: solo stato di lavoro, nessun Completion (ADR-0028). */
    async start(input: TaskIdInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      return transition(input, TASK_STATUS_TARGETS.start, tx);
    },

    /** in_progress → open, «rimetti da fare»: nessun Completion né rettifica. */
    async markTodo(input: TaskIdInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      return transition(input, TASK_STATUS_TARGETS.markTodo, tx);
    },

    /**
     * Completa l'occorrenza con un Completion datato adesso (ADR-0004).
     * L'`activityId` nasce al primo completamento e si riusa dopo una
     * rettifica, così la stessa azione non conta due volte (ADR-0003).
     */
    async complete(input: TaskIdInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      return transition(input, TASK_STATUS_TARGETS.complete, tx, {
        effect: async (conn, occurrence, now, task) => {
          const activityId = occurrence.activityId ?? ids();
          const completionId = ids();
          await conn.insert(taskCompletion).values({
            id: completionId,
            occurrenceId: occurrence.id,
            activityId,
            occurredAt: now,
            provenance: "manual",
            createdAt: now,
          });
          await outbox.append(conn, {
            type: "TaskCompleted",
            taskId: input.taskId,
            occurrenceId: occurrence.id,
            completionId,
            activityId,
            occurredAt: now,
          });
          await outbox.append(conn, {
            type: "TaskOccurrenceClosed",
            taskId: input.taskId,
            seriesId: task.seriesId,
            occurrenceId: occurrence.id,
            status: "completed",
            occurredAt: now,
          });
          return ok({ activityId, closedAt: null });
        },
      });
    },

    /** Salta l'occorrenza: la chiude e lo registra nell'outbox. */
    async skip(input: TaskIdInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      return transition(input, TASK_STATUS_TARGETS.skip, tx, {
        effect: async (conn, occurrence, now, task) => {
          await outbox.append(conn, {
            type: "TaskOccurrenceClosed",
            taskId: input.taskId,
            seriesId: task.seriesId,
            occurrenceId: occurrence.id,
            status: "skipped",
            occurredAt: now,
          });
          return ok({ closedAt: now });
        },
      });
    },

    /** Cancella l'occorrenza: la chiude e lo registra nell'outbox. */
    async cancel(input: TaskIdInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      return transition(input, TASK_STATUS_TARGETS.cancel, tx, {
        effect: async (conn, occurrence, now, task) => {
          await outbox.append(conn, {
            type: "TaskOccurrenceClosed",
            taskId: input.taskId,
            seriesId: task.seriesId,
            occurrenceId: occurrence.id,
            status: "cancelled",
            occurredAt: now,
          });
          return ok({ closedAt: now });
        },
      });
    },

    /**
     * Riapertura di un completamento: una Rectification annulla l'ultimo
     * Completion e l'occorrenza torna a `open` (o `in_progress`, se richiesto).
     * Il Completion resta interrogabile. Riaprire verso lo stato già corrente è
     * un no-op; da `skipped` o `cancelled` non si riapre.
     */
    async reopen(
      input: TaskIdInput & { to?: "open" | "in_progress" },
      tx?: TaskCommandDb,
    ): Promise<Result<Task>> {
      const target = input.to ?? "open";

      return transition(input, target, tx, {
        violation: reopenViolation,
        effect: async (conn, occurrence, now, task) => {
          const [active] = await conn
            .select({ id: taskCompletion.id, activityId: taskCompletion.activityId })
            .from(taskCompletion)
            .leftJoin(taskRectification, eq(taskRectification.completionId, taskCompletion.id))
            .where(
              and(eq(taskCompletion.occurrenceId, occurrence.id), isNull(taskRectification.id)),
            )
            .orderBy(desc(taskCompletion.occurredAt))
            .limit(1);

          // Dopo il backfill della 0007 ogni occorrenza completata ha un
          // Completion attivo; se mancasse, si riapre comunque senza rettifica.
          if (active) {
            const rectificationId = ids();
            await conn.insert(taskRectification).values({
              id: rectificationId,
              completionId: active.id,
              action: "revert",
              reason: null,
              provenance: "manual",
              createdAt: now,
            });
            await outbox.append(conn, {
              type: "TaskCompletionReverted",
              taskId: input.taskId,
              occurrenceId: occurrence.id,
              completionId: active.id,
              activityId: occurrence.activityId ?? active.activityId,
              rectificationId,
              occurredAt: now,
            });
          }

          await outbox.append(conn, {
            type: "TaskOccurrenceReopened",
            taskId: input.taskId,
            seriesId: task.seriesId,
            occurrenceId: occurrence.id,
            status: target,
            schedule: task.schedule,
            occurredAt: now,
          });

          return ok({ closedAt: null });
        },
      });
    },

    /**
     * Deletion con grazia: scrive `deletedAt` e nasconde il task dalle viste.
     * Non elimina righe e non tocca l'occorrenza; il purge arriva con la
     * retention (ADR-0011).
     */
    async delete(input: TaskIdInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      const now = clock.now();

      return runInTransaction(db, tx, async (conn) => {
        const current = await findTaskIncludingDeleted(conn, input.taskId, input.occurrenceId);

        if (!current) return err(notFound());
        if (current.deletedAt) return ok(current);

        // La cancellazione è reversibile, ma resta una scrittura: ADR-0002
        // non prevede eccezioni per uno Space archiviato.
        const invalidSpace = await spaceError(spacePort, current.spaceId);
        if (invalidSpace) return err(invalidSpace);

        const [updated] = await conn
          .update(task)
          .set({ deletedAt: now, version: current.version + 1, updatedAt: now })
          .where(and(eq(task.id, input.taskId), eq(task.version, current.version)))
          .returning({ id: task.id });

        if (!updated) {
          const latest = await findTaskIncludingDeleted(conn, input.taskId);
          return err(versionConflict(latest?.version ?? current.version));
        }

        const view = await findTaskIncludingDeleted(conn, input.taskId, current.occurrenceId);
        return view ? ok(view) : err(notFound());
      });
    },

    /**
     * Ripristino entro la finestra di grazia. Un task attivo è un no-op; uno
     * Space archiviato o cancellato impedisce il rientro, perché il task
     * tornerebbe in una vista che non accetta scritture.
     */
    async restore(input: TaskIdInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      const now = clock.now();

      return runInTransaction(db, tx, async (conn) => {
        const current = await findTaskIncludingDeleted(conn, input.taskId, input.occurrenceId);

        if (!current) return err(notFound());
        if (!current.deletedAt) return ok(current);

        const violation = restoreViolation(current.deletedAt, now);
        if (violation) return err(violation);

        const invalidSpace = await spaceError(spacePort, current.spaceId);
        if (invalidSpace) return err(invalidSpace);

        const [updated] = await conn
          .update(task)
          .set({ deletedAt: null, version: current.version + 1, updatedAt: now })
          .where(and(eq(task.id, input.taskId), eq(task.version, current.version)))
          .returning({ id: task.id });

        if (!updated) {
          const latest = await findTaskIncludingDeleted(conn, input.taskId);
          return err(versionConflict(latest?.version ?? current.version));
        }

        const view = await findTask(conn, input.taskId, current.occurrenceId);
        return view ? ok(view) : err(notFound());
      });
    },

    /**
     * Trasforma un task una tantum in serie (ADR-0029): la sua occorrenza
     * diventa l'ancora e le altre si materializzano nella finestra. Serve una
     * sola occorrenza con uno Schedule e nessuna regola già scritta.
     */
    async setRecurrence(input: SetRecurrenceInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      const now = clock.now();

      return runInTransaction(db, tx, async (conn) => {
        // Lock della riga del Task prima di leggere le occorrenze e di scrivere.
        const locked = await lockTask(conn, input.taskId);
        if (!locked || locked.deletedAt) return err(notFound());

        const invalidSpace = await spaceError(spacePort, locked.spaceId);
        if (invalidSpace) return err(invalidSpace);

        if (locked.recurrenceRule !== null) {
          return err({ code: "domain_rule_violation", message: "Il task è già una serie." });
        }

        const parsed = parseRecurrenceRule(input.recurrenceRule);
        if (!parsed.ok) return parsed;

        const set = await loadOccurrences(conn, input.taskId);
        if (!set) return err(notFound());

        const [anchor] = set.rows;
        const schedule = anchor ? scheduleFromRow(anchor) : null;
        if (!anchor || set.rows.length > 1 || !schedule) {
          return err({
            code: "validation_error",
            message: "Per aggiungere una regola serve una sola occorrenza con uno Schedule.",
          });
        }

        const [updated] = await conn
          .update(task)
          .set({
            recurrenceRule: serializeRecurrenceRule(parsed.value),
            version: set.version + 1,
            updatedAt: now,
          })
          .where(
            and(eq(task.id, input.taskId), eq(task.version, set.version), isNull(task.deletedAt)),
          )
          .returning({ id: task.id });

        if (!updated) {
          const latest = await findTask(conn, input.taskId, anchor.id);
          return err(versionConflict(latest?.version ?? set.version));
        }

        await conn
          .update(taskOccurrence)
          .set({ recurrenceAt: occurrenceInstant(schedule), updatedAt: now })
          .where(eq(taskOccurrence.id, anchor.id));

        await materializeSeries(conn, { ids, outbox }, input.taskId, now);

        const view = await findTask(conn, input.taskId, anchor.id);
        return view ? ok(view) : err(notFound());
      });
    },

    /**
     * Toglie la regola: le occorrenze future aperte diventano `cancelled`, il
     * Task torna una tantum. Passato, occorrenze in corso e storia non si
     * toccano; senza regola il comando è un no-op.
     */
    async removeRecurrence(input: { taskId: string }, tx?: TaskCommandDb): Promise<Result<Task>> {
      const now = clock.now();

      return runInTransaction(db, tx, async (conn) => {
        // Lock della riga del Task prima di leggere le occorrenze e di scrivere.
        const locked = await lockTask(conn, input.taskId);
        if (!locked || locked.deletedAt) return err(notFound());

        // Senza regola il comando è un no-op: nessuna scrittura e nessun
        // controllo Space, come per un comando che non cambia nulla.
        if (locked.recurrenceRule === null) {
          const view = await findTask(conn, input.taskId);
          return view ? ok(view) : err(notFound());
        }

        const invalidSpace = await spaceError(spacePort, locked.spaceId);
        if (invalidSpace) return err(invalidSpace);

        const set = await loadOccurrences(conn, input.taskId);
        if (!set) return err(notFound());

        const cancelledIds = occurrencesToCancelOnRuleRemoval(set.rows, now);

        for (const occurrenceId of cancelledIds) {
          await conn
            .update(taskOccurrence)
            .set({ status: "cancelled", closedAt: now, updatedAt: now })
            .where(eq(taskOccurrence.id, occurrenceId));

          await outbox.append(conn, {
            type: "TaskOccurrenceClosed",
            taskId: input.taskId,
            seriesId: set.seriesId,
            occurrenceId,
            status: "cancelled",
            occurredAt: now,
          });
        }

        const [updated] = await conn
          .update(task)
          .set({ recurrenceRule: null, version: set.version + 1, updatedAt: now })
          .where(and(eq(task.id, input.taskId), eq(task.version, set.version)))
          .returning({ id: task.id });

        if (!updated) {
          const latest = await findTask(conn, input.taskId);
          return err(versionConflict(latest?.version ?? set.version));
        }

        const view = await findTask(conn, input.taskId);
        return view ? ok(view) : err(notFound());
      });
    },

    /**
     * Cancella la serie: le occorrenze da cancellare si chiudono con un evento
     * ciascuna, il Task riceve `endedAt` e l'evento di serie una volta sola.
     * Un replay su una serie già cancellata non scrive nulla.
     */
    async cancelSeries(input: { taskId: string }, tx?: TaskCommandDb): Promise<Result<Task>> {
      const now = clock.now();

      return runInTransaction(db, tx, async (conn) => {
        // Lock della riga del Task prima di leggere le occorrenze e di scrivere.
        const locked = await lockTask(conn, input.taskId);
        if (!locked || locked.deletedAt) return err(notFound());

        if (locked.recurrenceRule === null) {
          return err({ code: "domain_rule_violation", message: "Il task non è una serie." });
        }

        const invalidSpace = await spaceError(spacePort, locked.spaceId);
        if (invalidSpace) return err(invalidSpace);

        const set = await loadOccurrences(conn, input.taskId);
        if (!set) return err(notFound());

        const cancelledIds = occurrencesToCancelOnSeriesCancel(set.rows, now);

        if (cancelledIds.length === 0 && set.endedAt !== null) {
          const view = await findTask(conn, input.taskId);
          return view ? ok(view) : err(notFound());
        }

        for (const occurrenceId of cancelledIds) {
          await conn
            .update(taskOccurrence)
            .set({ status: "cancelled", closedAt: now, updatedAt: now })
            .where(eq(taskOccurrence.id, occurrenceId));

          await outbox.append(conn, {
            type: "TaskOccurrenceClosed",
            taskId: input.taskId,
            seriesId: set.seriesId,
            occurrenceId,
            status: "cancelled",
            occurredAt: now,
          });
        }

        const cancelsSeries = set.endedAt === null;
        const [updated] = await conn
          .update(task)
          .set({ endedAt: set.endedAt ?? now, version: set.version + 1, updatedAt: now })
          .where(and(eq(task.id, input.taskId), eq(task.version, set.version)))
          .returning({ id: task.id });

        if (!updated) {
          const latest = await findTask(conn, input.taskId);
          return err(versionConflict(latest?.version ?? set.version));
        }

        if (cancelsSeries) {
          await outbox.append(conn, {
            type: "TaskSeriesCancelled",
            taskId: input.taskId,
            seriesId: set.seriesId,
            occurredAt: now,
          });
        }

        const view = await findTask(conn, input.taskId);
        return view ? ok(view) : err(notFound());
      });
    },

    /**
     * Estende la finestra di materializzazione di ogni serie attiva: il job
     * giornaliero del worker, una transazione per serie. Le serie in uno Space
     * non scrivibile si saltano.
     */
    async extendSeriesWindows(): Promise<{ tasks: number; created: number }> {
      const now = clock.now();
      const series = await db
        .select({ id: task.id, spaceId: task.spaceId })
        .from(task)
        .where(and(isNotNull(task.recurrenceRule), isNull(task.endedAt), isNull(task.deletedAt)));

      let tasks = 0;
      let created = 0;

      for (const row of series) {
        const invalidSpace = await spaceError(spacePort, row.spaceId);
        if (invalidSpace) continue;

        const result = await db.transaction((conn) =>
          materializeSeries(conn, { ids, outbox }, row.id, now),
        );

        tasks += 1;
        created += result.created;
      }

      return { tasks, created };
    },
  };
}

export type TaskCommands = ReturnType<typeof createTaskCommands>;
