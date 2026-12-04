import { defaultLocale } from "@web/lib/i18n/config";

const relativeFormatter = new Intl.RelativeTimeFormat(defaultLocale, { numeric: "auto" });

const dateFormatter = new Intl.DateTimeFormat(defaultLocale, { day: "numeric", month: "short" });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Tempo trascorso da un istante passato: «ora», «5 minuti fa», «ieri». Oltre
 * una settimana la data dice di più di «3 settimane fa».
 */
export function formatRelativeTime(value: string, now: Date = new Date()): string {
  const date = new Date(value);
  const elapsed = Math.max(0, now.getTime() - date.getTime());

  if (elapsed < MINUTE) return relativeFormatter.format(0, "second");
  if (elapsed < HOUR) return relativeFormatter.format(-Math.floor(elapsed / MINUTE), "minute");
  if (elapsed < DAY) return relativeFormatter.format(-Math.floor(elapsed / HOUR), "hour");
  if (elapsed < 7 * DAY) return relativeFormatter.format(-Math.floor(elapsed / DAY), "day");
  return dateFormatter.format(date);
}
