import type { LocalDate } from "./schedule";

/** Momento a orologio locale: un giorno di calendario e i millisecondi dalla mezzanotte. */
export type LocalDateTime = { date: LocalDate; timeMs: number };

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);
  if (cached) return cached;
  const created = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  formatters.set(timeZone, created);
  return created;
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, "0");
}

function formatDate(year: number, month: number, day: number): LocalDate {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

function parseDate(date: LocalDate): { year: number; month: number; day: number } {
  return {
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)),
    day: Number(date.slice(8, 10)),
  };
}

/** Mezzanotte locale del giorno, letta come se fosse UTC (nessuna timezone). */
function dayStartMs(date: LocalDate): number {
  const { year, month, day } = parseDate(date);
  return Date.UTC(year, month - 1, day);
}

/** Momento a orologio locale letto come se fosse UTC: base per l'aritmetica. */
function wallClockMs(local: LocalDateTime): number {
  return dayStartMs(local.date) + local.timeMs;
}

/**
 * Scarto dell'orologio locale rispetto a UTC, in millisecondi, all'istante
 * dato. Usa solo `Intl.DateTimeFormat` e le date UTC di `Date`.
 */
function offsetAt(instantMs: number, timeZone: string): number {
  return wallClockMs(toLocalDateTime(new Date(instantMs), timeZone)) - instantMs;
}

/**
 * Giorno e millisecondi dalla mezzanotte locale dell'istante nella timezone
 * data. `hourCycle: "h23"` rende la mezzanotte l'ora 0 e mantiene i
 * millisecondi dell'istante.
 */
export function toLocalDateTime(instant: Date, timeZone: string): LocalDateTime {
  const parts = formatter(timeZone).formatToParts(instant);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";

  const timeMs =
    Number(part("hour")) * HOUR_MS +
    Number(part("minute")) * MINUTE_MS +
    Number(part("second")) * 1000 +
    instant.getUTCMilliseconds();

  return {
    date: formatDate(Number(part("year")), Number(part("month")), Number(part("day"))),
    timeMs,
  };
}

/**
 * Istante il cui orologio locale nella timezone data segna `local`.
 *
 * Politica DST (compatible disambiguation, RFC 5545 §3.3.5): un orario
 * inesistente nel buco di primavera avanza della lunghezza del buco, così
 * 02:30 diventa 03:30 a Europe/Rome; un orario ambiguo nella piega d'autunno
 * sceglie l'istante precedente, cioè quello con l'offset estivo. I
 * millisecondi di `local` sono conservati.
 */
export function fromLocalDateTime(local: LocalDateTime, timeZone: string): Date {
  const requested = wallClockMs(local);
  const offsetBefore = offsetAt(requested - DAY_MS, timeZone);
  const offsetAfter = offsetAt(requested + DAY_MS, timeZone);

  const candidates = [requested - offsetBefore, requested - offsetAfter];
  const valid = candidates.filter(
    (candidate) => offsetAt(candidate, timeZone) === requested - candidate,
  );
  if (valid.length > 0) return new Date(Math.min(...valid));

  // Buco: nessun istante segna l'orario richiesto; si sposta avanti della
  // lunghezza del salto, cioè si applica l'offset precedente al cambio.
  return new Date(requested - offsetBefore);
}

/** Aggiunge `days` giorni di calendario, con aritmetica UTC sulla data. */
export function addDays(date: LocalDate, days: number): LocalDate {
  const target = new Date(dayStartMs(date) + days * DAY_MS);
  return formatDate(target.getUTCFullYear(), target.getUTCMonth() + 1, target.getUTCDate());
}

/** Giorni di calendario tra due date: `to - from`, negativo quando `to < from`. */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round((dayStartMs(to) - dayStartMs(from)) / DAY_MS);
}

/** Giorno ISO della settimana: 1 = lunedì ... 7 = domenica. */
export function isoWeekday(date: LocalDate): number {
  const { year, month, day } = parseDate(date);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

/** Numero di giorni del mese (1..12), con il calendario gregoriano. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Stesso giorno `months` mesi dopo, con `day` come giorno ancora e limitato
 * alla fine del mese di arrivo. Supporta mesi negativi.
 */
export function addMonthsClamped(date: LocalDate, months: number, day: number): LocalDate {
  const { year, month } = parseDate(date);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = index - targetYear * 12 + 1;
  return formatDate(targetYear, targetMonth, Math.min(day, daysInMonth(targetYear, targetMonth)));
}
