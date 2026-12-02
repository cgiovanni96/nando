import type { Schedule } from "./schedule";

/**
 * Eventi del modulo Task (ADR-0004). Fanno parte del contratto: i comandi li
 * scrivono nell'outbox nella stessa transazione dell'aggregato (ADR-0029) e
 * Habits li consumerà in M5 per creare e rettificare le evidenze, deduplicate
 * per `activityId`.
 *
 * Catalogo delle occorrenze (ADR-0029); il payload dell'outbox alimenta il
 * producer delle Notifications (NAS-166):
 * - `TaskOccurrenceScheduled`: alla nascita di un'occorrenza con Schedule, cioè
 *   alla creazione del task e alla materializzazione della serie.
 * - `TaskOccurrenceRescheduled`: quando lo Schedule di un'occorrenza cambia.
 * - `TaskOccurrenceClosed`: al complete, skip e cancel, comprese le
 *   cancellazioni da rimozione della regola e da `cancelSeries`.
 * - `TaskOccurrenceReopened`: alla riapertura di un'occorrenza completata.
 * - `TaskOccurrenceRemoved`: quando «Tutta la serie» o uno split tolgono
 *   un'occorrenza futura non toccata: la regola non la genera più e la riga
 *   sparisce (ADR-0029). Le richieste di notifica pendenti vanno cancellate.
 * - `TaskSeriesCancelled`: a `cancelSeries`, una volta per la serie.
 * - `TaskReminderChanged`: il promemoria del Task è cambiato; il producer
 *   riregistra dueSoon e starts delle sue occorrenze aperte (NAS-166).
 * - `TaskDeleted`: il Task è andato nel cestino; il producer chiude con
 *   `cancelled` le notifiche delle sue occorrenze aperte (NAS-170).
 * - `TaskRestored`: il Task è uscito dal cestino; il producer riregistra le
 *   notifiche delle occorrenze aperte come alla loro nascita (NAS-170).
 * - `TaskTitleChanged`: il titolo del Task è cambiato; il producer aggiorna il
 *   testo delle sole richieste ancora pendenti (NAS-170).
 */
export type TaskCompleted = {
  type: "TaskCompleted";
  taskId: string;
  occurrenceId: string;
  completionId: string;
  activityId: string;
  occurredAt: Date;
};

export type TaskCompletionReverted = {
  type: "TaskCompletionReverted";
  taskId: string;
  occurrenceId: string;
  completionId: string;
  activityId: string;
  rectificationId: string;
  occurredAt: Date;
};

/** Riferimento comune agli eventi di una singola occorrenza della serie. */
export type OccurrenceRef = {
  taskId: string;
  seriesId: string;
  occurrenceId: string;
  occurredAt: Date;
};

export type TaskOccurrenceScheduled = OccurrenceRef & {
  type: "TaskOccurrenceScheduled";
  schedule: Schedule;
};

export type TaskOccurrenceRescheduled = OccurrenceRef & {
  type: "TaskOccurrenceRescheduled";
  schedule: Schedule | null;
};

export type TaskOccurrenceClosed = OccurrenceRef & {
  type: "TaskOccurrenceClosed";
  status: "completed" | "skipped" | "cancelled";
};

export type TaskOccurrenceReopened = OccurrenceRef & {
  type: "TaskOccurrenceReopened";
  status: "open" | "in_progress";
  schedule: Schedule | null;
};

export type TaskOccurrenceRemoved = OccurrenceRef & {
  type: "TaskOccurrenceRemoved";
};

export type TaskSeriesCancelled = {
  type: "TaskSeriesCancelled";
  taskId: string;
  seriesId: string;
  occurredAt: Date;
};

export type TaskReminderChanged = {
  type: "TaskReminderChanged";
  taskId: string;
  seriesId: string;
  occurredAt: Date;
};

/** Riferimento comune agli eventi che riguardano tutto il Task. */
type TaskRef = {
  taskId: string;
  seriesId: string;
  occurredAt: Date;
};

export type TaskDeleted = TaskRef & { type: "TaskDeleted" };

export type TaskRestored = TaskRef & { type: "TaskRestored" };

export type TaskTitleChanged = TaskRef & { type: "TaskTitleChanged" };

export type TaskEvent =
  | TaskCompleted
  | TaskCompletionReverted
  | TaskOccurrenceScheduled
  | TaskOccurrenceRescheduled
  | TaskOccurrenceClosed
  | TaskOccurrenceReopened
  | TaskOccurrenceRemoved
  | TaskSeriesCancelled
  | TaskReminderChanged
  | TaskDeleted
  | TaskRestored
  | TaskTitleChanged;

/** Record dell'outbox pronto per la scrittura, sulla stessa transazione. */
export type TaskOutboxRecord = {
  type: string;
  aggregateType: "task";
  aggregateId: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
};

/**
 * Copia un valore del payload: ogni `Date` diventa una stringa ISO, anche
 * dentro lo `schedule` annidato; le date locali restano `AAAA-MM-GG`.
 */
function toPayloadValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(toPayloadValue);
  if (typeof value === "object" && value !== null) {
    const record: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      record[key] = toPayloadValue(inner);
    }
    return record;
  }
  return value;
}

/**
 * Traduce un evento di dominio nel record dell'outbox: `type` resta in colonna,
 * il payload è l'evento senza `type` con gli istanti in ISO. L'`aggregateId` è
 * il Task della serie.
 */
export function toTaskOutboxRecord(event: TaskEvent): TaskOutboxRecord {
  const { type, ...payload } = event;

  return {
    type,
    aggregateType: "task",
    aggregateId: event.taskId,
    occurredAt: event.occurredAt,
    payload: toPayloadValue(payload) as Record<string, unknown>,
  };
}
