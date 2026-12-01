import type { DomainError, Result } from "@nando/kernel";
import { err, ok } from "@nando/kernel";

import type { LocalDate } from "./schedule";

/**
 * Sottoinsieme RRULE (RFC 5545) accettato da Nando: daily, weekly, monthly,
 * yearly, `interval`, `byweekday` (senza ordinali), `count` e `until`. Ogni
 * altra chiave o valore è rifiutato, mai ignorato (ADR-0004, ADR-0029).
 */
export const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;

/** Giorno della settimana del sottoinsieme RRULE, da lunedì a domenica. */
export type Weekday = (typeof WEEKDAYS)[number];

/** Frequenza del sottoinsieme RRULE; il resto è rifiutato. */
export type RecurrenceFrequency = "daily" | "weekly" | "monthly" | "yearly";

/**
 * Fine della serie: un numero di occorrenze oppure una data locale o un
 * istante UTC. Le forme fuori da questo sottoinsieme sono rifiutate.
 */
export type RecurrenceEnd =
  | { kind: "count"; count: number }
  | { kind: "untilDate"; until: LocalDate }
  | { kind: "untilInstant"; until: Date };

/**
 * Value object della Recurrence rule (ADR-0004): solo la frequenza, l'intervallo,
 * i giorni della settimana e la fine. `byWeekday` è vuoto fuori da WEEKLY,
 * ordinato da lunedì a domenica e senza duplicati.
 */
export type RecurrenceRule = {
  freq: RecurrenceFrequency;
  interval: number;
  byWeekday: readonly Weekday[];
  end: RecurrenceEnd | null;
};

/** Parte di etichetta UI: una chiave i18n con i suoi parametri, già ordinata. */
export type RecurrenceLabelPart = { key: string; params: Record<string, string | number> };

const ALLOWED_KEYS = new Set(["FREQ", "INTERVAL", "BYDAY", "COUNT", "UNTIL"]);

const FREQUENCY_BY_UPPER: Record<string, RecurrenceFrequency> = {
  DAILY: "daily",
  WEEKLY: "weekly",
  MONTHLY: "monthly",
  YEARLY: "yearly",
};

const FREQUENCY_TO_UPPER: Record<RecurrenceFrequency, string> = {
  daily: "DAILY",
  weekly: "WEEKLY",
  monthly: "MONTHLY",
  yearly: "YEARLY",
};

const ORDINAL_WEEKDAY = /^[+-]?\d+[A-Z]{2}$/;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function invalid(message: string): DomainError {
  return { code: "validation_error", message };
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function isRealDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12) return false;
  const lastDay = month === 2 && isLeapYear(year) ? 29 : (DAYS_IN_MONTH[month - 1] ?? 0);
  return day >= 1 && day <= lastDay;
}

function utcInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): Date {
  const instant = new Date(0);
  instant.setUTCFullYear(year, month - 1, day);
  instant.setUTCHours(hour, minute, second, 0);
  return instant;
}

function parseBoundedInteger(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1000) return null;
  return parsed;
}

function parseUntil(value: string): RecurrenceEnd | null {
  if (/^\d{8}$/.test(value)) {
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(4, 6));
    const day = Number(value.slice(6, 8));
    if (!isRealDate(year, month, day)) return null;
    const until: LocalDate = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
    return { kind: "untilDate", until };
  }

  if (/^\d{8}T\d{6}Z$/.test(value)) {
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(4, 6));
    const day = Number(value.slice(6, 8));
    const hour = Number(value.slice(9, 11));
    const minute = Number(value.slice(11, 13));
    const second = Number(value.slice(13, 15));
    if (!isRealDate(year, month, day)) return null;
    if (hour > 23 || minute > 59 || second > 59) return null;
    return { kind: "untilInstant", until: utcInstant(year, month, day, hour, minute, second) };
  }

  return null;
}

/**
 * Interpreta una Recurrence rule del sottoinsieme RRULE: prefisso `RRULE:`
 * facoltativo, parti `KEY=VALUE` separate da `;`, chiavi e valori senza
 * distinzione di maiuscole. Ogni chiave o valore fuori dal sottoinsieme è
 * rifiutato con `validation_error`; l'`INTERVAL` va da 1 in poi e vale 1 se
 * assente, `BYDAY` è ordinato da lunedì a domenica.
 */
export function parseRecurrenceRule(text: string): Result<RecurrenceRule> {
  const trimmed = text.trim();
  const body = trimmed.toUpperCase().startsWith("RRULE:")
    ? trimmed.slice("RRULE:".length).trim()
    : trimmed;

  if (body.length === 0) {
    return err(invalid("La regola di ricorrenza deve specificare FREQ."));
  }

  const parts = new Map<string, string>();
  for (const raw of body.split(";")) {
    const segment = raw.trim();
    if (segment.length === 0) {
      return err(invalid("La regola di ricorrenza contiene una parte vuota."));
    }

    const separator = segment.indexOf("=");
    if (separator === -1) {
      return err(invalid("La regola di ricorrenza usa parti KEY=VALUE."));
    }

    const key = segment.slice(0, separator).trim().toUpperCase();
    const value = segment
      .slice(separator + 1)
      .trim()
      .toUpperCase();

    if (!ALLOWED_KEYS.has(key)) {
      return err(invalid(`La chiave ${key} non fa parte del sottoinsieme supportato.`));
    }
    if (parts.has(key)) {
      return err(invalid(`La chiave ${key} compare più di una volta.`));
    }
    if (value.length === 0) {
      return err(invalid(`La chiave ${key} ha un valore vuoto.`));
    }

    parts.set(key, value);
  }

  const freqValue = parts.get("FREQ");
  if (freqValue === undefined) {
    return err(invalid("La regola di ricorrenza deve specificare FREQ."));
  }
  const freq = FREQUENCY_BY_UPPER[freqValue];
  if (freq === undefined) {
    return err(invalid(`La frequenza ${freqValue} non fa parte del sottoinsieme supportato.`));
  }

  if (parts.has("COUNT") && parts.has("UNTIL")) {
    return err(invalid("COUNT e UNTIL non possono comparire insieme."));
  }

  let interval = 1;
  const intervalValue = parts.get("INTERVAL");
  if (intervalValue !== undefined) {
    const parsed = parseBoundedInteger(intervalValue);
    if (parsed === null) {
      return err(invalid("INTERVAL deve essere un intero tra 1 e 1000."));
    }
    interval = parsed;
  }

  const byWeekday: Weekday[] = [];
  const byDayValue = parts.get("BYDAY");
  if (byDayValue !== undefined) {
    if (freq !== "weekly") {
      return err(invalid("BYDAY è ammesso solo con FREQ=WEEKLY."));
    }

    const seen = new Set<string>();
    for (const raw of byDayValue.split(",")) {
      const code = raw.trim();
      if (ORDINAL_WEEKDAY.test(code)) {
        return err(invalid("BYDAY non ammette ordinali: usa solo i giorni della settimana."));
      }
      const weekday = WEEKDAYS.find((candidate) => candidate === code);
      if (weekday === undefined) {
        return err(invalid(`Il giorno ${code} non fa parte del sottoinsieme supportato.`));
      }
      if (seen.has(code)) {
        return err(invalid(`Il giorno ${code} compare più di una volta in BYDAY.`));
      }
      seen.add(code);
      byWeekday.push(weekday);
    }
  }

  const sortedWeekdays = byWeekday.toSorted((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b));

  let end: RecurrenceEnd | null = null;
  const countValue = parts.get("COUNT");
  if (countValue !== undefined) {
    const count = parseBoundedInteger(countValue);
    if (count === null) {
      return err(invalid("COUNT deve essere un intero tra 1 e 1000."));
    }
    end = { kind: "count", count };
  } else {
    const untilValue = parts.get("UNTIL");
    if (untilValue !== undefined) {
      const parsed = parseUntil(untilValue);
      if (parsed === null) {
        return err(
          invalid("UNTIL deve essere una data AAAA-MM-GG o un istante UTC AAAA-MM-GGTHH:MM:SSZ."),
        );
      }
      end = parsed;
    }
  }

  return ok({ freq, interval, byWeekday: sortedWeekdays, end });
}

function serializeDate(date: LocalDate): string {
  return date.replaceAll("-", "");
}

function serializeInstant(instant: Date): string {
  const year = String(instant.getUTCFullYear()).padStart(4, "0");
  const month = pad2(instant.getUTCMonth() + 1);
  const day = pad2(instant.getUTCDate());
  const hour = pad2(instant.getUTCHours());
  const minute = pad2(instant.getUTCMinutes());
  const second = pad2(instant.getUTCSeconds());
  return `${year}${month}${day}T${hour}${minute}${second}Z`;
}

/**
 * Risale alla forma canonica del sottoinsieme RRULE, senza prefisso e in
 * maiuscolo: `FREQ;INTERVAL;BYDAY;COUNT|UNTIL`. `INTERVAL` si omette quando vale
 * 1 e `BYDAY` quando è vuoto. Ogni altro campo è fuori dal sottoinsieme.
 */
export function serializeRecurrenceRule(rule: RecurrenceRule): string {
  const parts = [`FREQ=${FREQUENCY_TO_UPPER[rule.freq]}`];

  if (rule.interval !== 1) {
    parts.push(`INTERVAL=${rule.interval}`);
  }

  if (rule.byWeekday.length > 0) {
    const ordered = rule.byWeekday.toSorted((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b));
    parts.push(`BYDAY=${ordered.join(",")}`);
  }

  if (rule.end?.kind === "count") {
    parts.push(`COUNT=${rule.end.count}`);
  } else if (rule.end?.kind === "untilDate") {
    parts.push(`UNTIL=${serializeDate(rule.end.until)}`);
  } else if (rule.end?.kind === "untilInstant") {
    parts.push(`UNTIL=${serializeInstant(rule.end.until)}`);
  }

  return parts.join(";");
}

/**
 * Compone l'etichetta UI della Recurrence rule come parti i18n ordinate:
 * frequenza, giorni della settimana (solo weekly) e fine. Il sottoinsieme è
 * quello di `parseRecurrenceRule`; ogni altra forma è già stata rifiutata.
 */
export function recurrenceLabel(rule: RecurrenceRule): RecurrenceLabelPart[] {
  const parts: RecurrenceLabelPart[] = [
    {
      key: `task.recurrence.frequency.${rule.freq}`,
      params: { count: rule.interval },
    },
  ];

  if (rule.freq === "weekly") {
    const ordered = rule.byWeekday.toSorted((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b));
    for (const weekday of ordered) {
      parts.push({ key: `task.recurrence.weekday.${weekday.toLowerCase()}`, params: {} });
    }
  }

  if (rule.end?.kind === "count") {
    parts.push({ key: "task.recurrence.end.count", params: { count: rule.end.count } });
  } else if (rule.end?.kind === "untilDate") {
    parts.push({ key: "task.recurrence.end.untilDate", params: { date: rule.end.until } });
  } else if (rule.end?.kind === "untilInstant") {
    parts.push({
      key: "task.recurrence.end.untilInstant",
      params: { instant: rule.end.until.toISOString() },
    });
  }

  return parts;
}
