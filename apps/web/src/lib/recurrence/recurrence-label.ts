import type { TFunction } from "i18next";

import { formatLocalDate } from "@web/lib/format/datetime";
import {
  RECURRENCE_FREQUENCIES,
  WEEKDAYS,
  type RecurrenceFrequency,
  type RecurrenceLabelPart,
} from "./recurrence-draft";

type WeekdayKey = Lowercase<(typeof WEEKDAYS)[number]>;

const WEEKDAY_KEYS: readonly string[] = WEEKDAYS.map((day) => day.toLowerCase());

function isFrequency(value: string): value is RecurrenceFrequency {
  return (RECURRENCE_FREQUENCIES as readonly string[]).includes(value);
}

function isWeekdayKey(value: string): value is WeekdayKey {
  return WEEKDAY_KEYS.includes(value);
}

function numberParam(part: RecurrenceLabelPart, name: string): number {
  const value = Number(part.params[name]);
  return Number.isFinite(value) ? value : 1;
}

function stringParam(part: RecurrenceLabelPart, name: string): string {
  return String(part.params[name] ?? "");
}

/** Una parte tradotta; una chiave che il catalogo non conosce non si mostra. */
function translatePart(t: TFunction, part: RecurrenceLabelPart): string | null {
  const [, , group = "", name = ""] = part.key.split(".");

  if (group === "frequency" && isFrequency(name)) {
    return t(`task.recurrence.frequency.${name}`, { count: numberParam(part, "count") });
  }

  if (group === "weekday" && isWeekdayKey(name)) {
    return t(`task.recurrence.weekday.${name}`);
  }

  if (group === "end" && name === "count") {
    return t("task.recurrence.end.count", { count: numberParam(part, "count") });
  }

  if (group === "end" && (name === "untilDate" || name === "untilInstant")) {
    const value = stringParam(part, name === "untilDate" ? "date" : "instant");
    return t("task.recurrence.end.until", { date: formatLocalDate(value.slice(0, 10), "medium") });
  }

  return null;
}

/**
 * Etichetta della regola dalle parti i18n del server (NAS-162): frequenza,
 * giorni separati da virgola, fine. «Non si ripete» senza regola.
 */
export function formatRecurrenceLabel(
  t: TFunction,
  parts: readonly RecurrenceLabelPart[] | null,
): string {
  if (parts === null || parts.length === 0) return t("task.recurrence.none");

  const segments: string[] = [];
  const weekdays: string[] = [];

  for (const part of parts) {
    const text = translatePart(t, part);
    if (text === null) continue;

    if (part.key.startsWith("task.recurrence.weekday.")) {
      weekdays.push(text);
      continue;
    }

    if (weekdays.length > 0) {
      segments.push(weekdays.join(", "));
      weekdays.length = 0;
    }

    segments.push(text);
  }

  if (weekdays.length > 0) segments.push(weekdays.join(", "));

  return segments.join(" · ");
}
