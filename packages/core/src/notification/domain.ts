import type { DomainError } from "@nando/kernel";

/**
 * Notifications (ADR-0006, ADR-0029): servizio core che riceve richieste dai
 * producer, le programma e crea le notifiche in-app. Non conosce Task, Habit o
 * Proposal: il producer calcola `triggerAt` e scrive titolo e testo.
 */

export const NOTIFICATION_SOURCES = ["tasks", "habits", "ai", "system"] as const;
export type NotificationSource = (typeof NOTIFICATION_SOURCES)[number];

export const NOTIFICATION_PRIORITIES = ["low", "normal", "high"] as const;
export type NotificationPriority = (typeof NOTIFICATION_PRIORITIES)[number];

/** Perché una notifica o una richiesta pendente è stata chiusa (ADR-0006). */
export const RESOLUTION_REASONS = [
  "completed",
  "cancelled",
  "skipped",
  "superseded",
  "rescheduled",
] as const;
export type ResolutionReason = (typeof RESOLUTION_REASONS)[number];

/** Stato del dispatcher: `pending` → `fired` | `cancelled`. */
export const SCHEDULED_NOTIFICATION_STATUSES = ["pending", "fired", "cancelled"] as const;
export type ScheduledNotificationStatus = (typeof SCHEDULED_NOTIFICATION_STATUSES)[number];

/** Retention di Notification e ScheduledNotification chiuse (ADR-0011). */
export const NOTIFICATION_RETENTION_DAYS = 30;

/** Default degli offset (ADR-0029): all-day il giorno prima, timed mezz'ora prima. */
export const DEFAULT_ALL_DAY_OFFSET_MINUTES = 1440;
export const DEFAULT_TIMED_OFFSET_MINUTES = 30;

/** Ora locale di riferimento degli all-day: l'offset si conta da qui (ADR-0029). */
export const ALL_DAY_REFERENCE_TIME = "08:00";

/** Limite degli offset: oltre una settimana un promemoria non serve. */
export const MAX_REMINDER_OFFSET_MINUTES = 7 * 1440;

export const NOTIFICATION_TITLE_MAX_LENGTH = 200;
export const NOTIFICATION_BODY_MAX_LENGTH = 1000;
export const NOTIFICATION_KEY_MAX_LENGTH = 200;

/** Entità sorgente della notifica: riferimento cross-module senza FK (ADR-0003). */
export type EntityRef = { type: string; id: string };

/**
 * Richiesta di un producer (ADR-0006). `requestId` è la chiave di idempotenza
 * della registrazione; `dedupKey` l'identità logica, stabile tra reschedule;
 * `threadKey` il gruppo del supersede.
 */
export type NotificationRequestInput = {
  requestId: string;
  recipientId: string;
  dedupKey: string;
  threadKey: string;
  source: NotificationSource;
  entityRef: EntityRef;
  trigger: string;
  triggerAt: Date;
  timeZone: string;
  title: string;
  body: string;
  deepLink: string | null;
  priority: NotificationPriority;
  /**
   * Thread da chiudere quando questa richiesta scatta: le notifiche attive lì
   * ricevono `resolvedAt` con motivo `superseded`. L'overdue di un'occorrenza
   * chiude così il promemoria del thread `task:{occurrenceId}` (ADR-0029).
   */
  resolvesThreadKey?: string | null;
};

export type ScheduledNotification = Omit<
  NotificationRequestInput,
  "entityRef" | "resolvesThreadKey"
> & {
  id: string;
  resolvesThreadKey: string | null;
  entityType: string;
  entityId: string;
  status: ScheduledNotificationStatus;
  firedAt: Date | null;
  cancelledAt: Date | null;
  resolutionReason: ResolutionReason | null;
  createdAt: Date;
  updatedAt: Date;
};

export type Notification = {
  id: string;
  requestId: string;
  recipientId: string;
  dedupKey: string;
  threadKey: string;
  source: NotificationSource;
  entityType: string;
  entityId: string;
  trigger: string;
  title: string;
  body: string;
  deepLink: string | null;
  priority: NotificationPriority;
  createdAt: Date;
  readAt: Date | null;
  dismissedAt: Date | null;
  resolvedAt: Date | null;
  resolutionReason: ResolutionReason | null;
  supersededBy: string | null;
  updatedAt: Date;
};

/**
 * Preferenze dell'utente. In M3 contano solo gli offset di default; digest e
 * quiet hours stanno nel modello di ADR-0006 e arrivano con l'email (v1.1).
 */
export type NotificationSettings = {
  userId: string;
  timeZone: string;
  allDayOffsetMinutes: number;
  timedOffsetMinutes: number;
  quietHoursStart: string;
  quietHoursEnd: string;
  digestEnabled: boolean;
  digestTime: string;
  version: number;
  createdAt: Date | null;
  updatedAt: Date | null;
};

/** Offset di default che il producer legge per calcolare `triggerAt`. */
export type ReminderDefaults = {
  allDayOffsetMinutes: number;
  allDayReferenceTime: string;
  timedOffsetMinutes: number;
};

export type NotificationSettingsUpdate = {
  allDayOffsetMinutes: number;
  timedOffsetMinutes: number;
};

/** Selettore della risoluzione: una notifica logica o un intero thread. */
export type ResolveTarget = { dedupKey: string } | { threadKey: string };

/** Una notifica è attiva finché non è dismessa né risolta: il centro mostra queste. */
export function isActive(notification: Pick<Notification, "dismissedAt" | "resolvedAt">): boolean {
  return notification.dismissedAt === null && notification.resolvedAt === null;
}

function invalid(message: string, details?: unknown): DomainError {
  return details === undefined
    ? { code: "validation_error", message }
    : { code: "validation_error", message, details };
}

function keyViolation(field: string, value: string): DomainError | null {
  if (value.trim().length === 0 || value.length > NOTIFICATION_KEY_MAX_LENGTH) {
    return invalid(`${field} non valida.`, { field });
  }

  return null;
}

/** Controlla la richiesta del producer prima di toccare il database. */
export function requestViolation(input: NotificationRequestInput): DomainError | null {
  const keys = [
    keyViolation("dedupKey", input.dedupKey),
    keyViolation("threadKey", input.threadKey),
    keyViolation("trigger", input.trigger),
    keyViolation("entityRef.type", input.entityRef.type),
  ];
  const keyError = keys.find((error) => error !== null);
  if (keyError) return keyError;

  if (Number.isNaN(input.triggerAt.getTime())) {
    return invalid("triggerAt non valido.", { field: "triggerAt" });
  }

  const title = input.title.trim();
  if (title.length === 0 || title.length > NOTIFICATION_TITLE_MAX_LENGTH) {
    return invalid("Titolo della notifica non valido.", { field: "title" });
  }

  if (input.body.length > NOTIFICATION_BODY_MAX_LENGTH) {
    return invalid("Testo della notifica troppo lungo.", { field: "body" });
  }

  if (input.deepLink !== null && !input.deepLink.startsWith("/")) {
    return invalid("Il deep link deve essere una route dell'app.", { field: "deepLink" });
  }

  return null;
}

/** Gli offset sono minuti interi fra 0 (al momento) e una settimana. */
export function offsetViolation(update: NotificationSettingsUpdate): DomainError | null {
  for (const [field, value] of Object.entries(update)) {
    if (!Number.isInteger(value) || value < 0 || value > MAX_REMINDER_OFFSET_MINUTES) {
      return invalid(`L'offset deve essere fra 0 e ${MAX_REMINDER_OFFSET_MINUTES} minuti.`, {
        field,
      });
    }
  }

  return null;
}

/** Preferenze di chi non le ha mai salvate: i default di ADR-0006 e ADR-0029. */
export function defaultSettings(userId: string, timeZone: string): NotificationSettings {
  return {
    userId,
    timeZone,
    allDayOffsetMinutes: DEFAULT_ALL_DAY_OFFSET_MINUTES,
    timedOffsetMinutes: DEFAULT_TIMED_OFFSET_MINUTES,
    quietHoursStart: "22:00",
    quietHoursEnd: "08:00",
    digestEnabled: false,
    digestTime: "08:00",
    version: 0,
    createdAt: null,
    updatedAt: null,
  };
}

export function reminderDefaults(settings: NotificationSettings): ReminderDefaults {
  return {
    allDayOffsetMinutes: settings.allDayOffsetMinutes,
    allDayReferenceTime: ALL_DAY_REFERENCE_TIME,
    timedOffsetMinutes: settings.timedOffsetMinutes,
  };
}
