import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { Clock, DomainError, Result } from "@nando/kernel";
import { err, ok } from "@nando/kernel";

import {
  normalizeTaskTitle,
  reminderViolation,
  reopenViolation,
  restoreViolation,
  spaceViolation,
  TASK_STATUS_TARGETS,
  titleViolation,
  transitionViolation,
  type ReminderMode,
  type RescheduleScope,
  type Task,
  type TaskStatus,
} from "./domain";
import { materializeSeries, siblingSlots } from "./materialize";
import {
  anchorColumns,
  anchorFromRow,
  findTask,
  findTaskIncludingDeleted,
  scheduleColumns,
  scheduleFromRow,
} from "./mapper";
import type { TaskCommandDb, TaskDatabase, TaskEventOutbox, TaskSpacePort } from "./ports";
import { parseRecurrenceRule, serializeRecurrenceRule, type RecurrenceRule } from "./recurrence";
import { overdueAt } from "./reminders";
import { buildSchedule, temporalState, type Schedule, type ScheduleInput } from "./schedule";
import {
  continuationRule,
  isFirstOccurrence,
  isTouched,
  occurrenceInstant,
  occurrencesToCancelOnRuleRemoval,
  occurrencesToCancelOnSeriesCancel,
  occurrencesToRemoveOnSplit,
  planRegeneration,
  redefineSeries,
  scheduleKey,
  slotKey,
  untilBefore,
  type RegenerationRow,
  type SeriesDefinition,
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

/** «Salta le precedenti»: l'occorrenza in ritardo da cui si salta all'indietro. */
export type SkipEarlierInput = {
  taskId: string;
  occurrenceId: string;
};

/** Esito di «Salta le precedenti»: l'occorrenza indicata e quante se ne sono saltate. */
export type SkipEarlierResult = {
  task: Task;
  skippedCount: number;
};

/** Promemoria del Task: vale per tutte le occorrenze, quindi senza scope. */
export type SetReminderInput = {
  taskId: string;
  expectedVersion: number;
  reminderMode: ReminderMode;
  reminderOffsetMinutes: number | null;
};

/**
 * Modifica dello Schedule o della regola di una serie con lo scope esplicito
 * (ADR-0029): «Solo questa», «Tutta la serie» o «Questa e le future».
 */
export type RescheduleInput = {
  taskId: string;
  occurrenceId: string;
  expectedVersion: number;
  scope: RescheduleScope;
  /** Schedule nuovo dell'occorrenza indicata. */
  schedule: ScheduleInput;
  /** Regola nuova; `null` tiene quella della serie. */
  recurrenceRule: string | null;
};

/** Occorrenza letta insieme ai dati del Task che la contengono. */
type OccurrenceRecord = {
  id: string;
  status: TaskStatus;
  isException: boolean;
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
  isException: taskOccurrence.isException,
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
      isException: row.isException,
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
  title: string;
  seriesId: string;
  recurrenceRule: string | null;
  endedAt: Date | null;
  spaceId: string | null;
  timeZone: string;
  reminderMode: ReminderMode;
  reminderOffsetMinutes: number | null;
  version: number;
  deletedAt: Date | null;
  anchorAllDay: boolean | null;
  anchorStartDate: string | null;
  anchorEndDate: string | null;
  anchorStartAt: Date | null;
  anchorEndAt: Date | null;
};

/**
 * Blocca la riga del Task prima di leggere le occorrenze e di scriverle: due
 * comandi di serie concorrenti si serializzano e un conflitto di versione non
 * può lasciare occorrenze cancellate dietro.
 */
async function lockTask(conn: TaskCommandDb, taskId: string): Promise<LockedTask | null> {
  const [row] = await conn
    .select({
      title: task.title,
      seriesId: task.seriesId,
      recurrenceRule: task.recurrenceRule,
      endedAt: task.endedAt,
      spaceId: task.spaceId,
      timeZone: task.timeZone,
      reminderMode: task.reminderMode,
      reminderOffsetMinutes: task.reminderOffsetMinutes,
      version: task.version,
      deletedAt: task.deletedAt,
      anchorAllDay: task.anchorAllDay,
      anchorStartDate: task.anchorStartDate,
      anchorEndDate: task.anchorEndDate,
      anchorStartAt: task.anchorStartAt,
      anchorEndAt: task.anchorEndAt,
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

function ruleViolation(message: string): DomainError {
  return { code: "domain_rule_violation", message };
}

/** Regola salvata: validata alla scrittura, quindi un errore qui è interno. */
function storedRule(text: string): RecurrenceRule {
  const parsed = parseRecurrenceRule(text);
  if (!parsed.ok) {
    throw new Error(`La regola di ricorrenza salvata non è valida: ${parsed.error.message}`);
  }
  return parsed.value;
}

/** Occorrenze del task con storia: almeno un Completion, anche rettificato. */
async function occurrencesWithHistory(conn: TaskCommandDb, taskId: string): Promise<Set<string>> {
  const rows = await conn
    .selectDistinct({ id: taskCompletion.occurrenceId })
    .from(taskCompletion)
    .innerJoin(taskOccurrence, eq(taskOccurrence.id, taskCompletion.occurrenceId))
    .where(eq(taskOccurrence.taskId, taskId));

  return new Set(rows.map((row) => row.id));
}

/** Le occorrenze come le leggono rigenerazione e split, con il predicato «toccata». */
function regenerationRows(set: OccurrenceSet, history: ReadonlySet<string>): RegenerationRow[] {
  return set.rows.map((row) => ({
    id: row.id,
    recurrenceAt: row.recurrenceAt,
    touched: isTouched({
      isException: row.isException,
      status: row.status,
      hasHistory: history.has(row.id),
    }),
    schedule: scheduleFromRow(row),
  }));
}

/** Tutto ciò che un comando con scope legge prima di scrivere. */
type RescheduleContext = {
  input: RescheduleInput;
  locked: LockedTask;
  set: OccurrenceSet;
  edited: OccurrenceRecord;
  next: Schedule;
  requested: RecurrenceRule | null;
  current: SeriesDefinition;
  now: Date;
};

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

  /**
   * Toglie occorrenze non toccate che la regola non genera più: la riga
   * sparisce, perché non porta fatti (ADR-0029), e un evento per ciascuna
   * permette a Notifications di cancellare le richieste pendenti.
   */
  async function removeOccurrences(
    conn: TaskCommandDb,
    ref: { taskId: string; seriesId: string },
    occurrenceIds: readonly string[],
    now: Date,
  ): Promise<void> {
    if (occurrenceIds.length === 0) return;

    await conn.delete(taskOccurrence).where(inArray(taskOccurrence.id, [...occurrenceIds]));

    for (const occurrenceId of occurrenceIds) {
      await outbox.append(conn, {
        type: "TaskOccurrenceRemoved",
        taskId: ref.taskId,
        seriesId: ref.seriesId,
        occurrenceId,
        occurredAt: now,
      });
    }
  }

  /** «Solo questa»: lo Schedule cambia e l'occorrenza diventa un'Exception. */
  async function rescheduleOccurrence(
    conn: TaskCommandDb,
    ctx: RescheduleContext,
  ): Promise<Result<Task>> {
    const { input, locked, edited, next, requested, current, now } = ctx;

    if (
      requested !== null &&
      serializeRecurrenceRule(requested) !== serializeRecurrenceRule(current.rule)
    ) {
      return err(
        ruleViolation(
          "La regola vale per la serie: scegli «Tutta la serie» o «Questa e le future».",
        ),
      );
    }

    if (sameSchedule(scheduleFromRow(edited), next)) {
      const view = await findTask(conn, input.taskId, edited.id);
      return view ? ok(view) : err(notFound());
    }

    await conn
      .update(taskOccurrence)
      .set({ ...scheduleColumns(next), isException: true, updatedAt: now })
      .where(eq(taskOccurrence.id, edited.id));

    await outbox.append(conn, {
      type: "TaskOccurrenceRescheduled",
      taskId: input.taskId,
      seriesId: locked.seriesId,
      occurrenceId: edited.id,
      schedule: next,
      occurredAt: now,
    });

    await conn
      .update(task)
      .set({ version: locked.version + 1, updatedAt: now })
      .where(eq(task.id, input.taskId));

    const view = await findTask(conn, input.taskId, edited.id);
    return view ? ok(view) : err(notFound());
  }

  /**
   * «Tutta la serie»: la definizione cambia e solo le occorrenze future non
   * toccate la seguono. Passate, toccate ed Exception restano come sono.
   */
  async function rescheduleSeries(
    conn: TaskCommandDb,
    ctx: RescheduleContext,
  ): Promise<Result<Task>> {
    const { input, locked, set, edited, next, requested, current, now } = ctx;

    const editedSchedule = scheduleFromRow(edited);
    if (!editedSchedule) {
      return err({ code: "validation_error", message: "L'occorrenza non ha uno Schedule." });
    }

    const definition = redefineSeries({
      current,
      edited: editedSchedule,
      next,
      requestedRule: requested,
    });
    const unchanged =
      serializeRecurrenceRule(definition.rule) === serializeRecurrenceRule(current.rule) &&
      scheduleKey(definition.anchor) === scheduleKey(current.anchor);

    if (unchanged) {
      const view = await findTask(conn, input.taskId, edited.id);
      return view ? ok(view) : err(notFound());
    }

    const history = await occurrencesWithHistory(conn, input.taskId);
    const blockedSlots = await siblingSlots(conn, {
      taskId: input.taskId,
      seriesId: locked.seriesId,
      timeZone: locked.timeZone,
    });

    const plan = planRegeneration({
      definition,
      rows: regenerationRows(set, history),
      blockedSlots,
      now,
      prefer: { id: edited.id, slot: slotKey(occurrenceInstant(next), locked.timeZone) },
    });

    const ref = { taskId: input.taskId, seriesId: locked.seriesId };
    await removeOccurrences(conn, ref, plan.toRemove, now);

    // Due passi: prima si liberano gli istanti, poi si scrivono i nuovi, così
    // l'indice unico su (task_id, recurrence_at) non vede due righe scambiarsi.
    if (plan.toUpdate.length > 0) {
      await conn
        .update(taskOccurrence)
        .set({ recurrenceAt: null })
        .where(
          inArray(
            taskOccurrence.id,
            plan.toUpdate.map((update) => update.id),
          ),
        );
    }

    for (const update of plan.toUpdate) {
      await conn
        .update(taskOccurrence)
        .set({
          ...scheduleColumns(update.occurrence.schedule),
          recurrenceAt: update.occurrence.at,
          updatedAt: now,
        })
        .where(eq(taskOccurrence.id, update.id));

      await outbox.append(conn, {
        type: "TaskOccurrenceRescheduled",
        ...ref,
        occurrenceId: update.id,
        schedule: update.occurrence.schedule,
        occurredAt: now,
      });
    }

    for (const occurrence of plan.toCreate) {
      const occurrenceId = ids();
      await conn.insert(taskOccurrence).values({
        id: occurrenceId,
        taskId: input.taskId,
        status: "open",
        recurrenceAt: occurrence.at,
        ...scheduleColumns(occurrence.schedule),
        createdAt: now,
        updatedAt: now,
      });

      await outbox.append(conn, {
        type: "TaskOccurrenceScheduled",
        ...ref,
        occurrenceId,
        schedule: occurrence.schedule,
        occurredAt: now,
      });
    }

    await conn
      .update(task)
      .set({
        recurrenceRule: serializeRecurrenceRule(definition.rule),
        ...anchorColumns(definition.anchor),
        // La rigenerazione copre tutta la finestra: la fine si ricalcola qui.
        endedAt: plan.ended ? (locked.endedAt ?? now) : null,
        version: locked.version + 1,
        updatedAt: now,
      })
      .where(eq(task.id, input.taskId));

    const removed = plan.toRemove.includes(edited.id);
    const view = await findTask(conn, input.taskId, removed ? undefined : edited.id);
    return view ? ok(view) : err(notFound());
  }

  /**
   * «Questa e le future» (Split) all'occorrenza X: la regola del Task vecchio
   * termina il giorno prima di X, le sue occorrenze non toccate da X in poi si
   * rimuovono e un Task nuovo della stessa serie riparte da X con lo Schedule
   * nuovo. Le toccate restano al Task vecchio, con la loro storia.
   */
  async function splitSeries(conn: TaskCommandDb, ctx: RescheduleContext): Promise<Result<Task>> {
    const { input, locked, set, edited, next, requested, current, now } = ctx;
    const splitAt = edited.recurrenceAt;

    if (splitAt === null) {
      return err({ code: "validation_error", message: "L'occorrenza non appartiene alla regola." });
    }

    if (isFirstOccurrence(current.anchor, splitAt)) {
      return err(
        ruleViolation(
          "Sulla prima occorrenza la modifica vale per tutta la serie: usa «Tutta la serie».",
        ),
      );
    }

    const history = await occurrencesWithHistory(conn, input.taskId);
    const rows = regenerationRows(set, history);
    const removedIds = occurrencesToRemoveOnSplit(rows, splitAt);

    // La prima occorrenza del Task nuovo non può cadere nel giorno di
    // un'occorrenza che resta al Task vecchio: la serie avrebbe due segnali.
    const remainingSlots = new Set(
      rows
        .filter((row) => row.recurrenceAt !== null && !removedIds.includes(row.id))
        .map((row) => slotKey(row.recurrenceAt as Date, locked.timeZone)),
    );
    if (remainingSlots.has(slotKey(occurrenceInstant(next), locked.timeZone))) {
      return err(
        ruleViolation(
          "In quel giorno la serie ha già un'occorrenza modificata o chiusa: usa «Solo questa».",
        ),
      );
    }

    const ref = { taskId: input.taskId, seriesId: locked.seriesId };
    await removeOccurrences(conn, ref, removedIds, now);

    await conn
      .update(task)
      .set({
        recurrenceRule: serializeRecurrenceRule({
          ...current.rule,
          end: untilBefore(splitAt, locked.timeZone),
        }),
        // La regola vecchia si ferma prima di X: non genera più nulla.
        endedAt: locked.endedAt ?? now,
        version: locked.version + 1,
        updatedAt: now,
      })
      .where(eq(task.id, input.taskId));

    const rule = requested ?? continuationRule(current, splitAt);
    const taskId = ids();

    const [created] = await conn
      .insert(task)
      .values({
        id: taskId,
        title: locked.title,
        spaceId: locked.spaceId,
        seriesId: locked.seriesId,
        recurrenceRule: serializeRecurrenceRule(rule),
        ...anchorColumns(next),
        timeZone: locked.timeZone,
        // Lo split eredita il promemoria del Task vecchio (ADR-0029).
        reminderMode: locked.reminderMode,
        reminderOffsetMinutes: locked.reminderOffsetMinutes,
        version: 1,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      })
      .returning({ id: task.id });

    if (!created) return err(internalError());

    const occurrenceId = ids();
    await conn.insert(taskOccurrence).values({
      id: occurrenceId,
      taskId,
      status: "open",
      recurrenceAt: occurrenceInstant(next),
      ...scheduleColumns(next),
      createdAt: now,
      updatedAt: now,
    });

    await outbox.append(conn, {
      type: "TaskOccurrenceScheduled",
      taskId,
      seriesId: locked.seriesId,
      occurrenceId,
      schedule: next,
      occurredAt: now,
    });

    await materializeSeries(conn, { ids, outbox }, taskId, now);

    const view = await findTask(conn, taskId, occurrenceId);
    return view ? ok(view) : err(internalError());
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
            // L'ancora della serie è lo Schedule della prima occorrenza.
            ...anchorColumns(isSeries ? content.value : null),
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

        // Il producer aggiorna il testo delle richieste ancora pendenti.
        if (title !== current.title) {
          await outbox.append(conn, {
            type: "TaskTitleChanged",
            taskId: input.taskId,
            seriesId: current.seriesId,
            occurredAt: now,
          });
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

    /**
     * «Salta le precedenti» (ADR-0029): su un'occorrenza in ritardo, salta
     * tutte le occorrenze `open` della stessa serie, anche di un Task nato da
     * uno split, con scadenza precedente. Ogni skip chiude la sua occorrenza e
     * va nell'outbox come uno skip singolo; le `in_progress` non si toccano.
     * L'occorrenza indicata resta com'è. Senza precedenti non scrive nulla.
     */
    async skipEarlier(
      input: SkipEarlierInput,
      tx?: TaskCommandDb,
    ): Promise<Result<SkipEarlierResult>> {
      const now = clock.now();

      return runInTransaction(db, tx, async (conn) => {
        const current = await findTask(conn, input.taskId, input.occurrenceId);
        if (!current) return err(notFound());

        const invalidSpace = await spaceError(spacePort, current.spaceId);
        if (invalidSpace) return err(invalidSpace);

        const schedule = current.schedule;
        if (!schedule || temporalState(schedule, current.status, now) !== "overdue") {
          return err(ruleViolation("Si saltano le precedenti solo da un'occorrenza in ritardo."));
        }

        // Scadenza come istante, come `overdueAt`: la fine del giorno locale per
        // un all-day, la fine per un timed. Si confronta nella timezone di
        // ciascun Task della serie.
        const due = sql`case when ${taskOccurrence.allDay} then ((${taskOccurrence.endDate} + 1)::timestamp at time zone ${task.timeZone}) else ${taskOccurrence.endAt} end`;
        const earlier = await conn
          .select({ id: taskOccurrence.id, taskId: taskOccurrence.taskId })
          .from(taskOccurrence)
          .innerJoin(task, eq(task.id, taskOccurrence.taskId))
          .where(
            and(
              eq(task.seriesId, current.seriesId),
              isNull(task.deletedAt),
              eq(taskOccurrence.status, "open"),
              ne(taskOccurrence.id, current.occurrenceId),
              sql`${due} < ${overdueAt(schedule).toISOString()}::timestamptz`,
            ),
          )
          .orderBy(asc(taskOccurrence.id))
          .for("update", { of: taskOccurrence });

        for (const occurrence of earlier) {
          await conn
            .update(taskOccurrence)
            .set({ status: "skipped", closedAt: now, updatedAt: now })
            .where(eq(taskOccurrence.id, occurrence.id));

          await outbox.append(conn, {
            type: "TaskOccurrenceClosed",
            taskId: occurrence.taskId,
            seriesId: current.seriesId,
            occurrenceId: occurrence.id,
            status: "skipped",
            occurredAt: now,
          });
        }

        // Ogni Task toccato cambia versione, come per uno skip singolo.
        const touchedTasks = [...new Set(earlier.map((occurrence) => occurrence.taskId))];
        for (const taskId of touchedTasks) {
          await conn
            .update(task)
            .set({ version: sql`${task.version} + 1`, updatedAt: now })
            .where(eq(task.id, taskId));
        }

        const view = await findTask(conn, input.taskId, input.occurrenceId);
        if (!view) return err(notFound());

        return ok({ task: view, skippedCount: earlier.length });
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
     * retention (ADR-0011). `TaskDeleted` fa chiudere al producer le notifiche
     * delle occorrenze aperte.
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

        await outbox.append(conn, {
          type: "TaskDeleted",
          taskId: input.taskId,
          seriesId: current.seriesId,
          occurredAt: now,
        });

        const view = await findTaskIncludingDeleted(conn, input.taskId, current.occurrenceId);
        return view ? ok(view) : err(notFound());
      });
    },

    /**
     * Ripristino entro la finestra di grazia. Un task attivo è un no-op; uno
     * Space archiviato o cancellato impedisce il rientro, perché il task
     * tornerebbe in una vista che non accetta scritture. `TaskRestored` fa
     * riregistrare al producer le notifiche delle occorrenze aperte.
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

        await outbox.append(conn, {
          type: "TaskRestored",
          taskId: input.taskId,
          seriesId: current.seriesId,
          occurredAt: now,
        });

        const view = await findTask(conn, input.taskId, current.occurrenceId);
        return view ? ok(view) : err(notFound());
      });
    },

    /**
     * Modifica lo Schedule o la regola di una serie con lo scope esplicito
     * (ADR-0029). Titolo e Space stanno sul Task e passano da `update`, senza
     * scope. Su una serie cancellata solo «Solo questa» resta possibile.
     */
    async reschedule(input: RescheduleInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      const now = clock.now();

      return runInTransaction(db, tx, async (conn) => {
        // Lock della riga del Task prima di leggere le occorrenze e di scrivere.
        const locked = await lockTask(conn, input.taskId);
        if (!locked || locked.deletedAt) return err(notFound());
        if (locked.version !== input.expectedVersion) return err(versionConflict(locked.version));

        if (locked.recurrenceRule === null) {
          return err(ruleViolation("Il task non è una serie: lo Schedule si cambia con update."));
        }

        const invalidSpace = await spaceError(spacePort, locked.spaceId);
        if (invalidSpace) return err(invalidSpace);

        const set = await loadOccurrences(conn, input.taskId);
        const edited = set?.rows.find((row) => row.id === input.occurrenceId);
        if (!set || !edited) return err(notFound());

        const next = buildSchedule(input.schedule, locked.timeZone);
        if (!next.ok) return next;

        let requested: RecurrenceRule | null = null;
        if (input.recurrenceRule !== null) {
          const parsed = parseRecurrenceRule(input.recurrenceRule);
          if (!parsed.ok) return parsed;
          requested = parsed.value;
        }

        const rule = storedRule(locked.recurrenceRule);
        const anchor = anchorFromRow(locked);
        if (!anchor) return err(internalError());

        // Senza fine la regola non finisce da sola: `endedAt` viene da cancelSeries.
        if (input.scope !== "occurrence" && locked.endedAt !== null && rule.end === null) {
          return err(ruleViolation("La serie è cancellata: si modifica solo un'occorrenza."));
        }

        const ctx: RescheduleContext = {
          input,
          locked,
          set,
          edited,
          next: next.value,
          requested,
          current: { rule, anchor },
          now,
        };

        if (input.scope === "occurrence") return rescheduleOccurrence(conn, ctx);
        if (input.scope === "series") return rescheduleSeries(conn, ctx);
        return splitSeries(conn, ctx);
      });
    },

    /**
     * Cambia il promemoria del Task, che vale per tutta la serie. Se cambia,
     * `TaskReminderChanged` fa riregistrare al producer dueSoon e starts
     * delle occorrenze aperte (ADR-0029). Gli stessi valori non scrivono.
     */
    async setReminder(input: SetReminderInput, tx?: TaskCommandDb): Promise<Result<Task>> {
      const violation = reminderViolation(input.reminderMode, input.reminderOffsetMinutes);
      if (violation) return err(violation);

      const now = clock.now();

      return runInTransaction(db, tx, async (conn) => {
        const locked = await lockTask(conn, input.taskId);
        if (!locked || locked.deletedAt) return err(notFound());
        if (locked.version !== input.expectedVersion) return err(versionConflict(locked.version));

        if (
          locked.reminderMode === input.reminderMode &&
          locked.reminderOffsetMinutes === input.reminderOffsetMinutes
        ) {
          const view = await findTask(conn, input.taskId);
          return view ? ok(view) : err(notFound());
        }

        const invalidSpace = await spaceError(spacePort, locked.spaceId);
        if (invalidSpace) return err(invalidSpace);

        await conn
          .update(task)
          .set({
            reminderMode: input.reminderMode,
            reminderOffsetMinutes: input.reminderOffsetMinutes,
            version: locked.version + 1,
            updatedAt: now,
          })
          .where(eq(task.id, input.taskId));

        await outbox.append(conn, {
          type: "TaskReminderChanged",
          taskId: input.taskId,
          seriesId: locked.seriesId,
          occurredAt: now,
        });

        const view = await findTask(conn, input.taskId);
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
            ...anchorColumns(schedule),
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
          .set({
            recurrenceRule: null,
            ...anchorColumns(null),
            version: set.version + 1,
            updatedAt: now,
          })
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
