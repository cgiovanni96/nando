import type { DomainError } from "@nando/kernel";

import type { LocalDate, Schedule, TemporalState } from "./schedule";

export const TASK_STATUSES = ["open", "in_progress", "completed", "skipped", "cancelled"] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_TITLE_MAX_LENGTH = 500;

/** Finestra di grazia della deletion prima della purge (ADR-0011). */
export const TASK_DELETION_GRACE_DAYS = 7;

const DAY_IN_MILLISECONDS = 24 * 60 * 60 * 1000;

/**
 * Comando → stato di arrivo. `start` e `markTodo` cambiano solo lo stato di
 * lavoro (ADR-0028); `complete` crea anche un Completion.
 */
export const TASK_STATUS_TARGETS = {
  start: "in_progress",
  markTodo: "open",
  complete: "completed",
  skip: "skipped",
  cancel: "cancelled",
} as const;

export type TaskStatusCommand = keyof typeof TASK_STATUS_TARGETS;

/**
 * Scope di modifica di una serie (ADR-0029): `occurrence` è «Solo questa»,
 * `series` «Tutta la serie», `following` «Questa e le future» (Split).
 */
export const RESCHEDULE_SCOPES = ["occurrence", "series", "following"] as const;

export type RescheduleScope = (typeof RESCHEDULE_SCOPES)[number];

/**
 * Promemoria del Task (ADR-0029): `default` usa gli offset di
 * NotificationSettings, `custom` il proprio `reminderOffsetMinutes` (0 = al
 * momento), `none` spegne dueSoon e starts. L'overdue resta sempre.
 */
export const REMINDER_MODES = ["default", "custom", "none"] as const;

export type ReminderMode = (typeof REMINDER_MODES)[number];

/** Offset massimo di un promemoria: una settimana, come i default. */
export const MAX_TASK_REMINDER_OFFSET_MINUTES = 7 * 1440;

/** `custom` richiede un offset intero fra 0 e una settimana; gli altri nessuno. */
export function reminderViolation(
  mode: ReminderMode,
  offsetMinutes: number | null,
): DomainError | null {
  if (mode !== "custom") {
    return offsetMinutes === null
      ? null
      : { code: "validation_error", message: "Solo un promemoria personalizzato ha un offset." };
  }

  if (
    offsetMinutes === null ||
    !Number.isInteger(offsetMinutes) ||
    offsetMinutes < 0 ||
    offsetMinutes > MAX_TASK_REMINDER_OFFSET_MINUTES
  ) {
    return {
      code: "validation_error",
      message: `L'offset del promemoria deve essere fra 0 e ${MAX_TASK_REMINDER_OFFSET_MINUTES} minuti.`,
    };
  }

  return null;
}

/**
 * Vista piatta del task: titolo, Space e timezone vengono dalla definizione,
 * stato e Schedule dall'occorrenza. L'API espone un solo oggetto.
 */
export type Task = {
  id: string;
  /** Occorrenza indirizzata dai comandi e dalle viste. */
  occurrenceId: string;
  /** Serie di appartenenza: `id` del Task alla creazione (ADR-0029). */
  seriesId: string;
  /** RRULE serializzata; `null` per un task una tantum. */
  recurrenceRule: string | null;
  /** Fine della serie: da qui la regola non genera altre occorrenze. */
  endedAt: Date | null;
  title: string;
  status: TaskStatus;
  /** Exception (ADR-0029): modificata con «Solo questa», la regola non la cambia più. */
  isException: boolean;
  /**
   * Prima occorrenza della regola del Task: lo split qui equivale a «Tutta la
   * serie» (ADR-0029). `false` per un task una tantum.
   */
  isFirstOccurrence: boolean;
  schedule: Schedule | null;
  timeZone: string;
  spaceId: string | null;
  /** Promemoria del Task: vale per tutte le occorrenze della serie. */
  reminderMode: ReminderMode;
  /** Solo con `custom`: minuti prima del riferimento, 0 = al momento. */
  reminderOffsetMinutes: number | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
};

/** Colonne della board: le tre che una card può occupare. */
export const BOARD_STATUSES = ["open", "in_progress", "completed"] as const;

/** Stato di una colonna della board. */
export type BoardStatus = (typeof BOARD_STATUSES)[number];

/** Orizzonti di scadenza selezionabili dai filtri della board. */
export const BOARD_HORIZONS = [7, 15, 30] as const;

/** Orizzonte di scadenza della board, in giorni. */
export type BoardHorizon = (typeof BOARD_HORIZONS)[number];

/** Giorni di Fatto: completamenti con occurredAt ≥ now − 7 giorni. */
export const BOARD_DONE_DAYS = 7;

/**
 * Voce della board: il task con il giorno locale di scadenza, lo stato
 * temporale e l'ultimo completamento, valutati ora.
 */
export type BoardEntry = Task & {
  /** `scheduleDueDate`, `null` senza Schedule. */
  dueDate: LocalDate | null;
  /** `temporalState(schedule, status, now)`; `null` se chiuso o senza Schedule. */
  temporalState: TemporalState | null;
  /** Ultimo Completion; `null` se status ≠ completed. */
  completedAt: Date | null;
  /**
   * Su un ritardo `open`, le occorrenze `open` della stessa serie con scadenza
   * precedente: le raccoglie la sua card (ADR-0029). 0 altrimenti.
   */
  earlierOpenCount: number;
};

/**
 * Voce dell'agenda: il task con lo Schedule (sempre presente) e i giorni locali
 * derivati, valutati nella timezone del Task.
 */
export type AgendaEntry = Omit<Task, "schedule"> & {
  schedule: Schedule;
  /** `null` per le occorrenze chiuse. */
  temporalState: TemporalState | null;
  dueDate: LocalDate;
  startDate: LocalDate | null;
};

/** Voce dello storico di un'occorrenza; le riaperture sono rettifiche. */
export type TaskHistoryEntry = {
  kind: "completed" | "reopened" | "skipped" | "cancelled";
  at: Date;
};

/** Ciò che il modulo Task deve sapere di uno Space, senza importarne lo schema. */
export type TaskSpaceSnapshot = {
  id: string;
  archivedAt: Date | null;
  deletedAt: Date | null;
};

const STATUS_LABELS: Record<TaskStatus, string> = {
  open: "aperto",
  in_progress: "in corso",
  completed: "completato",
  skipped: "saltato",
  cancelled: "cancellato",
};

export function normalizeTaskTitle(title: string): string {
  return title.trim();
}

export function titleViolation(title: string): DomainError | null {
  const normalized = normalizeTaskTitle(title);

  if (normalized.length === 0) {
    return { code: "validation_error", message: "Il titolo del task è obbligatorio." };
  }

  if (normalized.length > TASK_TITLE_MAX_LENGTH) {
    return {
      code: "validation_error",
      message: `Il titolo del task non può superare ${TASK_TITLE_MAX_LENGTH} caratteri.`,
    };
  }

  return null;
}

/** `open` e `in_progress` sono aperti; gli altri stati chiudono l'occorrenza. */
export function isTerminalStatus(status: TaskStatus): boolean {
  return status !== "open" && status !== "in_progress";
}

/**
 * Una transizione parte solo da uno stato aperto (`open` o `in_progress`). Lo
 * stesso stato è un no-op idempotente. Uno stato terminale non si lascia con
 * una transizione: riaprire un completamento è una Rectification (ADR-0004).
 */
export function transitionViolation(from: TaskStatus, to: TaskStatus): DomainError | null {
  if (from === to || !isTerminalStatus(from)) return null;

  return {
    code: "domain_rule_violation",
    message: `Un task ${STATUS_LABELS[from]} non può passare a ${STATUS_LABELS[to]}.`,
  };
}

/**
 * Si riapre solo un completamento (ADR-0004): la riapertura è una Rectification
 * del Completion. Riaprire verso lo stato già corrente è un no-op gestito dal
 * comando prima di questa regola.
 */
export function reopenViolation(from: TaskStatus): DomainError | null {
  if (from === "completed") return null;

  return { code: "domain_rule_violation", message: "Si riapre solo un task completato." };
}

/**
 * Uno Space archiviato è in sola lettura; uno cancellato non esiste per le
 * viste attive.
 */
export function spaceViolation(space: TaskSpaceSnapshot | null): DomainError | null {
  if (!space || space.deletedAt) {
    return { code: "not_found", message: "Space non trovato." };
  }

  if (space.archivedAt) {
    return { code: "domain_rule_violation", message: "Uno Space archiviato è in sola lettura." };
  }

  return null;
}

/**
 * Ultimo istante in cui un task cancellato è ancora ripristinabile.
 * Il calcolo è puro: la finestra è un dato di dominio, non una configurazione.
 */
export function restorableUntil(deletedAt: Date): Date {
  return new Date(deletedAt.getTime() + TASK_DELETION_GRACE_DAYS * DAY_IN_MILLISECONDS);
}

/**
 * Un task cancellato si ripristina solo dentro la finestra di grazia.
 * Un task attivo non ha nulla da ripristinare: il comando è un no-op.
 */
export function restoreViolation(deletedAt: Date | null, now: Date): DomainError | null {
  if (!deletedAt) return null;

  const deadline = restorableUntil(deletedAt);

  if (now.getTime() > deadline.getTime()) {
    return {
      code: "domain_rule_violation",
      message: "La finestra di grazia è scaduta: il task non è più ripristinabile.",
      details: { restorableUntil: deadline.toISOString() },
    };
  }

  return null;
}
