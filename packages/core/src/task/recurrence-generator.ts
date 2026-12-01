import {
  addDays,
  addMonthsClamped,
  daysBetween,
  fromLocalDateTime,
  isoWeekday,
  toLocalDateTime,
} from "./local-time";
import { WEEKDAYS, type RecurrenceRule } from "./recurrence";
import type { LocalDate, Schedule } from "./schedule";

/** Occorrenza generata da una Recurrence rule: l'istante d'inizio e lo Schedule. */
export type GeneratedOccurrence = { at: Date; schedule: Schedule };

function anchorStartDate(anchor: Schedule): LocalDate {
  if (anchor.allDay) return anchor.from ?? anchor.to;
  return toLocalDateTime(anchor.from ?? anchor.to, anchor.timeZone).date;
}

/**
 * Date locali d'inizio candidate, in ordine crescente e senza duplicati.
 * Ogni data si calcola dall'ancora, mai sommando alla precedente. La prima è
 * sempre l'ancora; per WEEKLY con BYDAY le settimane partono da lunedì e
 * contano dalla settimana dell'ancora, saltando i giorni fino all'ancora.
 */
function* candidateStartDates(rule: RecurrenceRule, anchorDate: LocalDate): Generator<LocalDate> {
  yield anchorDate;

  const anchorDay = Number(anchorDate.slice(8, 10));

  if (rule.freq === "daily") {
    for (let step = 1; ; step += 1) {
      yield addDays(anchorDate, step * rule.interval);
    }
  }

  if (rule.freq === "weekly") {
    if (rule.byWeekday.length === 0) {
      for (let step = 1; ; step += 1) {
        yield addDays(anchorDate, 7 * step * rule.interval);
      }
    }

    const monday = addDays(anchorDate, 1 - isoWeekday(anchorDate));
    const weekdays = rule.byWeekday.toSorted((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b));
    for (let week = 0; ; week += rule.interval) {
      const weekMonday = addDays(monday, 7 * week);
      for (const weekday of weekdays) {
        const date = addDays(weekMonday, WEEKDAYS.indexOf(weekday));
        if (date > anchorDate) yield date;
      }
    }
  }

  if (rule.freq === "monthly") {
    for (let step = 1; ; step += 1) {
      yield addMonthsClamped(anchorDate, step * rule.interval, anchorDay);
    }
  }

  if (rule.freq === "yearly") {
    for (let step = 1; ; step += 1) {
      yield addMonthsClamped(anchorDate, 12 * step * rule.interval, anchorDay);
    }
  }
}

/**
 * Costruisce l'occorrenza per una data locale d'inizio, mantenendo la forma a
 * orologio dell'ancora: ora locale d'inizio, ora locale di scadenza e scarto in
 * giorni tra le due date. Un all-day sposta le date dello stesso scarto.
 */
function buildOccurrence(
  anchor: Schedule,
  date: LocalDate,
  startTimeMs: number,
  dueTimeMs: number,
  dayOffset: number,
): GeneratedOccurrence {
  const timeZone = anchor.timeZone;

  if (anchor.allDay) {
    const schedule: Schedule = {
      allDay: true,
      from: anchor.from === null ? null : date,
      to: addDays(date, dayOffset),
      timeZone,
    };
    return { at: fromLocalDateTime({ date, timeMs: 0 }, timeZone), schedule };
  }

  const start = fromLocalDateTime({ date, timeMs: startTimeMs }, timeZone);
  const due = fromLocalDateTime({ date: addDays(date, dayOffset), timeMs: dueTimeMs }, timeZone);
  const schedule: Schedule = {
    allDay: false,
    from: anchor.from === null ? null : start,
    to: due,
    timeZone,
  };
  return { at: start, schedule };
}

/**
 * Materializza le occorrenze di una Recurrence rule nella finestra
 * `[from, to)`, ordinate per istante d'inizio. L'ancora è la prima occorrenza e
 * conta verso COUNT anche quando il suo giorno non è in BYDAY; le occorrenze
 * prima di `from` contano ma non tornano. La generazione si ferma al primo
 * inizio a o dopo `to` e quando la regola finisce, quindi termina sempre.
 */
export function generateOccurrences(
  rule: RecurrenceRule,
  anchor: Schedule,
  window: { from: Date; to: Date },
): GeneratedOccurrence[] {
  if (window.from.getTime() >= window.to.getTime()) return [];

  const timeZone = anchor.timeZone;
  const anchorDate = anchorStartDate(anchor);

  let startTimeMs = 0;
  let dueTimeMs = 0;
  let dayOffset = 0;

  if (anchor.allDay) {
    dayOffset = daysBetween(anchorDate, anchor.to);
  } else {
    const startLocal = toLocalDateTime(anchor.from ?? anchor.to, timeZone);
    const dueLocal = toLocalDateTime(anchor.to, timeZone);
    startTimeMs = startLocal.timeMs;
    dueTimeMs = dueLocal.timeMs;
    dayOffset = daysBetween(startLocal.date, dueLocal.date);
  }

  const occurrences: GeneratedOccurrence[] = [];
  let total = 0;

  for (const date of candidateStartDates(rule, anchorDate)) {
    const occurrence = buildOccurrence(anchor, date, startTimeMs, dueTimeMs, dayOffset);

    if (rule.end?.kind === "untilDate" && date > rule.end.until) break;
    if (rule.end?.kind === "untilInstant" && occurrence.at.getTime() > rule.end.until.getTime()) {
      break;
    }
    if (occurrence.at.getTime() >= window.to.getTime()) break;

    total += 1;
    if (occurrence.at.getTime() >= window.from.getTime()) occurrences.push(occurrence);

    if (rule.end?.kind === "count" && total >= rule.end.count) break;
  }

  return occurrences;
}
