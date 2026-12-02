import { and, eq, inArray, isNull, or, isNotNull } from "drizzle-orm";
import type { Clock, Result } from "@nando/kernel";

import type { NotificationRequestInput, ResolutionReason } from "../notification/domain";
import type { NotificationRequestPort } from "../notification/ports";
import type { ReminderMode, TaskStatus } from "./domain";
import { scheduleFromRow } from "./mapper";
import type { TaskCommandDb } from "./ports";
import {
  occurrenceThreadKey,
  occurrenceTriggers,
  overdueThreadKey,
  TASK_TRIGGER_KINDS,
  triggerDedupKey,
  triggerRequestId,
  triggerText,
  type TaskTrigger,
  type TaskTriggerKind,
} from "./reminders";
import type { Schedule } from "./schedule";
import { task, taskOccurrence } from "./schema";

/**
 * Eventi che il producer consuma: quelli delle occorrenze, il cambio di
 * promemoria, cestino, ripristino e titolo del Task e il cambio dei default in
 * NotificationSettings.
 */
export const TASK_NOTIFICATION_EVENT_TYPES = [
  "TaskOccurrenceScheduled",
  "TaskOccurrenceRescheduled",
  "TaskOccurrenceReopened",
  "TaskOccurrenceClosed",
  "TaskOccurrenceRemoved",
  "TaskReminderChanged",
  "TaskDeleted",
  "TaskRestored",
  "TaskTitleChanged",
  "NotificationSettingsChanged",
] as const;

/** Evento dell'outbox come arriva al producer: id, tipo e payload JSON. */
export type ProducerEvent = {
  eventId: string;
  type: string;
  payload: Record<string, unknown>;
};

export type TaskNotificationProducerDeps = {
  /** Porta `NotificationRequest`: l'unico canale verso Notifications. */
  notifications: NotificationRequestPort;
  /** Destinatario delle notifiche: l'owner (ADR-0012). */
  recipientId: string;
  clock: Clock;
};

/** Occorrenza letta dal producer, con i dati del Task che servono alla richiesta. */
type OccurrenceRow = {
  occurrenceId: string;
  taskId: string;
  seriesId: string;
  title: string;
  status: TaskStatus;
  reminderMode: ReminderMode;
  reminderOffsetMinutes: number | null;
  deletedAt: Date | null;
  schedule: Schedule | null;
};

const ACTIVE: TaskStatus[] = ["open", "in_progress"];

/** Trigger che dipendono dal promemoria; l'overdue no. */
const REMINDER_KINDS = ["dueSoon", "starts"] as const satisfies readonly TaskTriggerKind[];

const occurrenceSelection = {
  occurrenceId: taskOccurrence.id,
  taskId: task.id,
  seriesId: task.seriesId,
  title: task.title,
  status: taskOccurrence.status,
  reminderMode: task.reminderMode,
  reminderOffsetMinutes: task.reminderOffsetMinutes,
  deletedAt: task.deletedAt,
  timeZone: task.timeZone,
  allDay: taskOccurrence.allDay,
  startDate: taskOccurrence.startDate,
  endDate: taskOccurrence.endDate,
  startAt: taskOccurrence.startAt,
  endAt: taskOccurrence.endAt,
};

type SelectedRow = {
  occurrenceId: string;
  taskId: string;
  seriesId: string;
  title: string;
  status: TaskStatus;
  reminderMode: ReminderMode;
  reminderOffsetMinutes: number | null;
  deletedAt: Date | null;
  timeZone: string;
  allDay: boolean;
  startDate: string | null;
  endDate: string | null;
  startAt: Date | null;
  endAt: Date | null;
};

function toOccurrenceRow(row: SelectedRow): OccurrenceRow {
  return {
    occurrenceId: row.occurrenceId,
    taskId: row.taskId,
    seriesId: row.seriesId,
    title: row.title,
    status: row.status,
    reminderMode: row.reminderMode,
    reminderOffsetMinutes: row.reminderOffsetMinutes,
    deletedAt: row.deletedAt,
    schedule: scheduleFromRow(row),
  };
}

/** Un'occorrenza con Schedule: senza, non ha nulla da ricordare. */
const scheduled = or(isNotNull(taskOccurrence.endAt), isNotNull(taskOccurrence.endDate));

function stringField(payload: Record<string, unknown>, field: string): string | null {
  const value = payload[field];
  return typeof value === "string" ? value : null;
}

/** Motivo della risoluzione per lo stato di chiusura dell'occorrenza (ADR-0006). */
function closingReason(status: unknown): ResolutionReason {
  if (status === "completed" || status === "skipped") return status;
  return "cancelled";
}

/** Gli errori della porta fanno fallire il job: pg-boss riprova la consegna. */
function unwrap<T>(result: Result<T>): T {
  if (!result.ok)
    throw new Error(`Notifications ha rifiutato la richiesta: ${result.error.message}`);
  return result.value;
}

/**
 * Producer di Tasks verso Notifications (ADR-0029): per ogni evento legge il
 * proprio Task, calcola `triggerAt` con i default della porta e registra,
 * aggiorna o chiude le richieste. Notifications non legge Task.
 *
 * Ogni `requestId` deriva dall'evento e dalla notifica logica, quindi un
 * evento consegnato due volte non crea due richieste.
 */
export function createTaskNotificationProducer({
  notifications,
  recipientId,
  clock,
}: TaskNotificationProducerDeps) {
  async function loadOccurrence(
    conn: TaskCommandDb,
    occurrenceId: string,
  ): Promise<OccurrenceRow | null> {
    const [row] = await conn
      .select(occurrenceSelection)
      .from(taskOccurrence)
      .innerJoin(task, eq(task.id, taskOccurrence.taskId))
      .where(eq(taskOccurrence.id, occurrenceId))
      .limit(1);

    return row ? toOccurrenceRow(row) : null;
  }

  function requestInput(
    eventId: string,
    row: OccurrenceRow & { schedule: Schedule },
    trigger: TaskTrigger,
  ): NotificationRequestInput {
    const dedupKey = triggerDedupKey(row.occurrenceId, trigger.kind);
    const text = triggerText({ kind: trigger.kind, schedule: row.schedule, title: row.title });
    const isOverdue = trigger.kind === "overdue";

    return {
      requestId: triggerRequestId(eventId, dedupKey),
      recipientId,
      dedupKey,
      threadKey: isOverdue ? overdueThreadKey(row.seriesId) : occurrenceThreadKey(row.occurrenceId),
      source: "tasks",
      entityRef: { type: "task_occurrence", id: row.occurrenceId },
      trigger: trigger.trigger,
      triggerAt: trigger.triggerAt,
      timeZone: row.schedule.timeZone,
      title: text.title,
      body: text.body,
      deepLink: `/tasks/${row.taskId}`,
      priority: trigger.priority,
      // L'overdue chiude il promemoria della stessa occorrenza (ADR-0029).
      resolvesThreadKey: isOverdue ? occurrenceThreadKey(row.occurrenceId) : null,
    };
  }

  /** Chiude tutte le notifiche logiche dell'occorrenza con lo stesso motivo. */
  async function resolveOccurrence(
    conn: TaskCommandDb,
    occurrenceId: string,
    reason: ResolutionReason,
  ): Promise<void> {
    for (const kind of TASK_TRIGGER_KINDS) {
      unwrap(
        await notifications.resolve(
          { recipientId, target: { dedupKey: triggerDedupKey(occurrenceId, kind) }, reason },
          conn,
        ),
      );
    }
  }

  /**
   * Registra i trigger correnti dell'occorrenza. Con `rescheduled` chiude prima
   * i segnali già arrivati: la pendente invece si sostituisce con la richiesta
   * nuova. Un trigger che non serve più perde la sua pendente.
   */
  async function syncOccurrence(
    conn: TaskCommandDb,
    eventId: string,
    occurrenceId: string,
    rescheduled: boolean,
  ): Promise<void> {
    const row = await loadOccurrence(conn, occurrenceId);
    if (row) await syncRow(conn, eventId, row, rescheduled);
  }

  async function syncRow(
    conn: TaskCommandDb,
    eventId: string,
    row: OccurrenceRow,
    rescheduled: boolean,
  ): Promise<void> {
    const occurrenceId = row.occurrenceId;

    if (row.deletedAt || !row.schedule || !ACTIVE.includes(row.status)) {
      const reason = row.schedule && !row.deletedAt ? closingReason(row.status) : "rescheduled";
      await resolveOccurrence(conn, occurrenceId, row.deletedAt ? "cancelled" : reason);
      return;
    }

    const schedule = row.schedule;
    const defaults = await notifications.reminderDefaults(recipientId, conn);
    const triggers = occurrenceTriggers({
      schedule,
      reminder: { mode: row.reminderMode, offsetMinutes: row.reminderOffsetMinutes },
      defaults,
      now: clock.now(),
    });

    for (const kind of TASK_TRIGGER_KINDS) {
      const dedupKey = triggerDedupKey(occurrenceId, kind);

      if (rescheduled) {
        unwrap(
          await notifications.resolve(
            { recipientId, target: { dedupKey }, reason: "rescheduled", includePending: false },
            conn,
          ),
        );
      }

      const trigger = triggers.find((candidate) => candidate.kind === kind);
      if (trigger) {
        unwrap(
          await notifications.request(requestInput(eventId, { ...row, schedule }, trigger), conn),
        );
      } else {
        unwrap(
          await notifications.cancelPending({ recipientId, dedupKey, reason: "cancelled" }, conn),
        );
      }
    }
  }

  /**
   * Riregistra i trigger `kinds` delle occorrenze aperte, di solito i
   * promemoria (dueSoon e starts). `pendingOnly` tocca solo le richieste
   * ancora pendenti: un cambio dei default o del titolo non fa riarrivare una
   * notifica già scattata (ADR-0029). Un cambio del promemoria del Task
   * registra anche quelli ancora futuri.
   */
  async function refreshTriggers(
    conn: TaskCommandDb,
    eventId: string,
    rows: readonly OccurrenceRow[],
    options: { pendingOnly: boolean; kinds: readonly TaskTriggerKind[] },
  ): Promise<void> {
    const { pendingOnly, kinds } = options;
    if (rows.length === 0) return;

    const defaults = await notifications.reminderDefaults(recipientId, conn);
    const now = clock.now();

    for (const row of rows) {
      const schedule = row.schedule;
      if (!schedule) continue;

      const triggers = occurrenceTriggers({
        schedule,
        reminder: { mode: row.reminderMode, offsetMinutes: row.reminderOffsetMinutes },
        defaults,
        now,
      });

      for (const kind of kinds) {
        const dedupKey = triggerDedupKey(row.occurrenceId, kind);
        const trigger = triggers.find((candidate) => candidate.kind === kind);

        if (!trigger) {
          unwrap(
            await notifications.cancelPending({ recipientId, dedupKey, reason: "cancelled" }, conn),
          );
          continue;
        }

        const input = requestInput(eventId, { ...row, schedule }, trigger);
        const future = trigger.triggerAt.getTime() > now.getTime();

        unwrap(
          !pendingOnly && future
            ? await notifications.request(input, conn)
            : await notifications.replacePending(input, conn),
        );
      }
    }
  }

  /**
   * Occorrenze aperte e con Schedule, di un Task o dei Task in `default`. I
   * Task nel cestino restano fuori, salvo `includeDeleted`.
   */
  async function activeOccurrences(
    conn: TaskCommandDb,
    filter: { taskId: string } | { reminderMode: ReminderMode },
    includeDeleted = false,
  ): Promise<OccurrenceRow[]> {
    const rows = await conn
      .select(occurrenceSelection)
      .from(taskOccurrence)
      .innerJoin(task, eq(task.id, taskOccurrence.taskId))
      .where(
        and(
          "taskId" in filter
            ? eq(task.id, filter.taskId)
            : eq(task.reminderMode, filter.reminderMode),
          includeDeleted ? undefined : isNull(task.deletedAt),
          inArray(taskOccurrence.status, ACTIVE),
          scheduled,
        ),
      );

    return rows.map(toOccurrenceRow);
  }

  return {
    eventTypes: TASK_NOTIFICATION_EVENT_TYPES,

    /** Gestisce un evento sulla connessione della consegna, con la ricevuta del consumer. */
    async handle(event: ProducerEvent, conn: TaskCommandDb): Promise<void> {
      const occurrenceId = stringField(event.payload, "occurrenceId");

      switch (event.type) {
        case "TaskOccurrenceScheduled":
        case "TaskOccurrenceReopened":
          if (occurrenceId) await syncOccurrence(conn, event.eventId, occurrenceId, false);
          return;

        case "TaskOccurrenceRescheduled":
          if (occurrenceId) await syncOccurrence(conn, event.eventId, occurrenceId, true);
          return;

        case "TaskOccurrenceClosed":
          if (occurrenceId) {
            await resolveOccurrence(conn, occurrenceId, closingReason(event.payload.status));
          }
          return;

        case "TaskOccurrenceRemoved":
          if (occurrenceId) await resolveOccurrence(conn, occurrenceId, "cancelled");
          return;

        case "TaskReminderChanged": {
          const taskId = stringField(event.payload, "taskId");
          if (!taskId) return;
          const rows = await activeOccurrences(conn, { taskId });
          await refreshTriggers(conn, event.eventId, rows, {
            pendingOnly: false,
            kinds: REMINDER_KINDS,
          });
          return;
        }

        // Cestino e ripristino allineano le occorrenze aperte allo stato
        // attuale del Task: nel cestino si chiudono con `cancelled`, fuori si
        // riregistrano come alla nascita. Così l'ordine di consegna di un
        // delete e di un restore ravvicinati non conta.
        case "TaskDeleted":
        case "TaskRestored": {
          const taskId = stringField(event.payload, "taskId");
          if (!taskId) return;
          const rows = await activeOccurrences(conn, { taskId }, true);
          for (const row of rows) await syncRow(conn, event.eventId, row, false);
          return;
        }

        case "TaskTitleChanged": {
          const taskId = stringField(event.payload, "taskId");
          if (!taskId) return;
          const rows = await activeOccurrences(conn, { taskId });
          await refreshTriggers(conn, event.eventId, rows, {
            pendingOnly: true,
            kinds: TASK_TRIGGER_KINDS,
          });
          return;
        }

        case "NotificationSettingsChanged": {
          if (stringField(event.payload, "userId") !== recipientId) return;
          const rows = await activeOccurrences(conn, { reminderMode: "default" });
          await refreshTriggers(conn, event.eventId, rows, {
            pendingOnly: true,
            kinds: REMINDER_KINDS,
          });
          return;
        }

        default:
          return;
      }
    },
  };
}

export type TaskNotificationProducer = ReturnType<typeof createTaskNotificationProducer>;
