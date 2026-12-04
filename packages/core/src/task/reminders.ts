import { createHash } from "node:crypto";

import type { NotificationPriority, ReminderDefaults } from "../notification/domain";
import type { ReminderMode } from "./domain";
import { addDays, fromLocalDateTime } from "./local-time";
import type { Schedule } from "./schedule";

/**
 * Trigger di un'occorrenza (ADR-0006, ADR-0029): un punto ha `dueSoon` e
 * `overdue`, un intervallo `starts` e `overdue`.
 */
export const TASK_TRIGGER_KINDS = ["dueSoon", "starts", "overdue"] as const;

export type TaskTriggerKind = (typeof TASK_TRIGGER_KINDS)[number];

export type TaskTrigger = {
  kind: TaskTriggerKind;
  trigger: `task.${TaskTriggerKind}`;
  triggerAt: Date;
  priority: NotificationPriority;
};

/** Promemoria del Task come lo legge il calcolo dei trigger. */
export type ReminderSetting = {
  mode: ReminderMode;
  offsetMinutes: number | null;
};

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Priorità per trigger (ADR-0006): starts bassa, dueSoon normale, overdue alta. */
const PRIORITY: Record<TaskTriggerKind, NotificationPriority> = {
  starts: "low",
  dueSoon: "normal",
  overdue: "high",
};

function referenceTimeMs(time: string): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return (hours * 60 + minutes) * MINUTE_MS;
}

/**
 * Istante dell'overdue: la scadenza per un timed, la mezzanotte locale dopo il
 * giorno di scadenza per un all-day, che scade alla fine del suo giorno.
 */
export function overdueAt(schedule: Schedule): Date {
  if (!schedule.allDay) return schedule.to;
  return fromLocalDateTime({ date: addDays(schedule.to, 1), timeMs: 0 }, schedule.timeZone);
}

/**
 * Istante del promemoria, `offsetMinutes` prima del riferimento: l'inizio per
 * un intervallo, la scadenza per un punto.
 *
 * Per un all-day il riferimento è l'ora locale (le 08:00) del giorno, e
 * l'offset si conta in ore locali: 1440 minuti sono «il giorno prima alle
 * 08:00» anche nel weekend del cambio d'ora (ADR-0029). Per un timed l'offset
 * è tempo reale: mezz'ora prima della scadenza resta mezz'ora.
 */
export function reminderAt(
  schedule: Schedule,
  offsetMinutes: number,
  defaults: ReminderDefaults,
): Date {
  if (!schedule.allDay) {
    const reference = schedule.from ?? schedule.to;
    return new Date(reference.getTime() - offsetMinutes * MINUTE_MS);
  }

  const localMs = referenceTimeMs(defaults.allDayReferenceTime) - offsetMinutes * MINUTE_MS;
  const days = Math.floor(localMs / DAY_MS);

  return fromLocalDateTime(
    { date: addDays(schedule.from ?? schedule.to, days), timeMs: localMs - days * DAY_MS },
    schedule.timeZone,
  );
}

/** Minuti prima del riferimento, o `null` con il promemoria spento. */
export function reminderOffset(
  schedule: Schedule,
  reminder: ReminderSetting,
  defaults: ReminderDefaults,
): number | null {
  if (reminder.mode === "none") return null;
  if (reminder.mode === "custom") return reminder.offsetMinutes ?? 0;
  return schedule.allDay ? defaults.allDayOffsetMinutes : defaults.timedOffsetMinutes;
}

/**
 * Trigger da registrare per un'occorrenza, calcolati adesso. Un'occorrenza già
 * in ritardo programma solo l'overdue (ADR-0006). Un promemoria il cui
 * `triggerAt` è già passato resta: scatta al primo giro del dispatcher.
 */
export function occurrenceTriggers(input: {
  schedule: Schedule;
  reminder: ReminderSetting;
  defaults: ReminderDefaults;
  now: Date;
}): TaskTrigger[] {
  const { schedule, reminder, defaults, now } = input;
  const overdue: TaskTrigger = {
    kind: "overdue",
    trigger: "task.overdue",
    triggerAt: overdueAt(schedule),
    priority: PRIORITY.overdue,
  };

  if (now.getTime() >= overdue.triggerAt.getTime()) return [overdue];

  const offset = reminderOffset(schedule, reminder, defaults);
  if (offset === null) return [overdue];

  const kind: TaskTriggerKind = schedule.from === null ? "dueSoon" : "starts";

  return [
    {
      kind,
      trigger: `task.${kind}`,
      triggerAt: reminderAt(schedule, offset, defaults),
      priority: PRIORITY[kind],
    },
    overdue,
  ];
}

/** Notifica logica di un trigger: una per occorrenza e tipo. */
export function triggerDedupKey(occurrenceId: string, kind: TaskTriggerKind): string {
  return `task:${occurrenceId}:${kind}`;
}

/** Thread del promemoria dell'occorrenza: dueSoon e starts. */
export function occurrenceThreadKey(occurrenceId: string): string {
  return `task:${occurrenceId}`;
}

/** Thread dell'overdue (ADR-0029): uno per serie, così resta un solo ritardo. */
export function overdueThreadKey(seriesId: string): string {
  return `series:${seriesId}:overdue`;
}

/**
 * `requestId` deterministico dall'evento e dalla notifica logica: lo stesso
 * evento consegnato due volte produce la stessa richiesta, che Notifications
 * riconosce e non duplica (ADR-0006). Forma di un UUID v5 da SHA-256.
 */
export function triggerRequestId(eventId: string, dedupKey: string): string {
  const hex = createHash("sha256").update(`${eventId}:${dedupKey}`).digest("hex");
  const variant = ((Number.parseInt(hex.slice(16, 17), 16) & 0x3) | 0x8).toString(16);

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

function formatWhen(instantOrDate: Date | string, schedule: Schedule): string {
  const timeZone = schedule.timeZone;

  if (typeof instantOrDate === "string") {
    const date = fromLocalDateTime({ date: instantOrDate, timeMs: 12 * 60 * MINUTE_MS }, timeZone);
    return new Intl.DateTimeFormat("it-IT", {
      timeZone,
      weekday: "long",
      day: "numeric",
      month: "long",
    }).format(date);
  }

  const day = new Intl.DateTimeFormat("it-IT", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(instantOrDate);
  const time = new Intl.DateTimeFormat("it-IT", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(instantOrDate);

  return `${day} alle ${time}`;
}

/**
 * Testo italiano della notifica: il titolo del Task e una riga con il momento
 * del trigger, scritta in date assolute perché resta vera quando scatta.
 */
export function triggerText(input: { kind: TaskTriggerKind; schedule: Schedule; title: string }): {
  title: string;
  body: string;
} {
  const { kind, schedule, title } = input;

  if (kind === "starts") {
    return { title, body: `Inizia ${formatWhen(schedule.from ?? schedule.to, schedule)}.` };
  }
  if (kind === "dueSoon") {
    return { title, body: `Scade ${formatWhen(schedule.to, schedule)}.` };
  }
  return { title, body: `Scadenza passata: ${formatWhen(schedule.to, schedule)}.` };
}
