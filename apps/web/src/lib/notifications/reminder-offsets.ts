import type { TFunction } from "i18next";

/**
 * Offset dei promemoria in minuti (ADR-0029). Per un all-day l'offset si conta
 * dall'ora di riferimento locale del giorno (08:00), per un timed dalla
 * scadenza o dall'inizio. 0 = al momento.
 */
export const ALL_DAY_OFFSETS: readonly number[] = [0, 1440, 2880, 10_080];
export const TIMED_OFFSETS: readonly number[] = [0, 5, 10, 15, 30, 60, 120, 1440];

/** Ora di riferimento degli all-day quando le preferenze non sono ancora caricate. */
export const DEFAULT_ALL_DAY_REFERENCE_TIME = "08:00";

const MINUTES_PER_DAY = 1440;

/**
 * Le scelte di un Select: quelle proposte più il valore corrente, se è un
 * offset salvato altrove (dall'API o da una versione precedente) che la lista
 * non contiene. Un valore non si perde aprendo il menu.
 */
export function offsetChoices(allDay: boolean, current: number | null): number[] {
  const base = allDay ? ALL_DAY_OFFSETS : TIMED_OFFSETS;
  if (current === null || base.includes(current)) return [...base];

  return [...base, current].toSorted((a, b) => a - b);
}

function parseTime(value: string): number {
  const [hours = 0, minutes = 0] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function formatClock(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  return `${String(hours).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * Etichetta di un offset all-day: l'istante è `referenceTime` del giorno
 * rilevante meno l'offset, quindi 720 minuti sono «il giorno prima alle 20:00».
 */
export function formatAllDayOffset(t: TFunction, minutes: number, referenceTime: string): string {
  const instant = parseTime(referenceTime) - minutes;
  const days = -Math.floor(instant / MINUTES_PER_DAY);
  const time = formatClock(instant + days * MINUTES_PER_DAY);

  if (days === 0) return t("reminder.allDay.sameDay", { time });
  if (days === 1) return t("reminder.allDay.dayBefore", { time });
  if (days === 7) return t("reminder.allDay.weekBefore", { time });
  return t("reminder.allDay.daysBefore", { count: days, time });
}

/** Etichetta di un offset timed, nell'unità più grande che lo divide. */
export function formatTimedOffset(t: TFunction, minutes: number): string {
  if (minutes === 0) return t("reminder.timed.atTime");
  if (minutes === MINUTES_PER_DAY) return t("reminder.timed.dayBefore");
  if (minutes % MINUTES_PER_DAY === 0) {
    return t("reminder.timed.days", { count: minutes / MINUTES_PER_DAY });
  }
  if (minutes % 60 === 0) return t("reminder.timed.hours", { count: minutes / 60 });
  return t("reminder.timed.minutes", { count: minutes });
}

export function formatReminderOffset(
  t: TFunction,
  allDay: boolean,
  minutes: number,
  referenceTime: string = DEFAULT_ALL_DAY_REFERENCE_TIME,
): string {
  return allDay ? formatAllDayOffset(t, minutes, referenceTime) : formatTimedOffset(t, minutes);
}
