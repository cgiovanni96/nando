import type { TaskStatus } from "./domain";
import { fromLocalDateTime } from "./local-time";
import type { RecurrenceRule } from "./recurrence";
import { generateOccurrences, type GeneratedOccurrence } from "./recurrence-generator";
import type { Schedule } from "./schedule";

/** Finestra materializzata davanti a `now`: le occorrenze nascono 30 giorni prima. */
export const SERIES_WINDOW_DAYS = 30;

const DAY_MS = 86_400_000;

/** Istante più lontano rappresentabile da `Date`: la ricerca della fine non ha limite. */
const MAX_INSTANT = new Date(8.64e15);

/** Fine della finestra materializzata: `now` più i giorni della finestra. */
export function seriesWindowEnd(now: Date): Date {
  return new Date(now.getTime() + SERIES_WINDOW_DAYS * DAY_MS);
}

/**
 * Istante d'inizio dell'occorrenza: mezzanotte locale del giorno per un
 * all-day, l'inizio per un timed. È lo stesso istante che il generatore dà alla
 * prima occorrenza dell'ancora.
 */
export function occurrenceInstant(schedule: Schedule): Date {
  if (schedule.allDay) {
    return fromLocalDateTime({ date: schedule.from ?? schedule.to, timeMs: 0 }, schedule.timeZone);
  }
  return schedule.from ?? schedule.to;
}

/** Piano di materializzazione di una serie: cosa creare e se la regola è finita. */
export type SeriesPlan = { toCreate: GeneratedOccurrence[]; ended: boolean };

/**
 * Piano della finestra: le occorrenze generate dall'ancora fino a
 * `seriesWindowEnd(now)`, meno quelle già presenti (`existing` = `recurrenceAt`
 * in millisecondi). La serie è finita solo con una fine esplicita (`COUNT` o
 * `UNTIL`) e nessuna occorrenza dopo la finestra: senza fine non si genera mai
 * il vuoto e la ricerca si ferma subito.
 */
export function planSeriesWindow(input: {
  rule: RecurrenceRule;
  anchor: Schedule;
  existing: ReadonlySet<number>;
  now: Date;
}): SeriesPlan {
  const windowEnd = seriesWindowEnd(input.now);

  const generated = generateOccurrences(input.rule, input.anchor, {
    from: occurrenceInstant(input.anchor),
    to: windowEnd,
  });
  const toCreate = generated.filter((occurrence) => !input.existing.has(occurrence.at.getTime()));

  // La generazione si ferma da sola con una fine esplicita: COUNT e UNTIL
  // esauriscono, quindi cercare dopo la finestra termina sempre.
  const afterWindow =
    input.rule.end === null
      ? []
      : generateOccurrences(input.rule, input.anchor, { from: windowEnd, to: MAX_INSTANT });
  const ended = input.rule.end !== null && afterWindow.length === 0;

  return { toCreate, ended };
}

/** Occorrenza della serie come la legge il piano di cancellazione. */
export type SeriesOccurrenceState = {
  id: string;
  status: TaskStatus;
  recurrenceAt: Date | null;
};

/**
 * Occorrenza aperta e futura: quella che una cancellazione deve chiudere. Solo
 * `open`, perché `in_progress` è un lavoro già iniziato.
 */
function isFutureOpen(occurrence: SeriesOccurrenceState, now: Date): boolean {
  if (occurrence.status !== "open") return false;
  if (occurrence.recurrenceAt === null) return false;
  return occurrence.recurrenceAt.getTime() > now.getTime();
}

/**
 * Cancellazione della serie: si chiudono tutte le occorrenze future aperte,
 * compresa la prossima: la serie non lascia un task una tantum.
 */
export function occurrencesToCancelOnSeriesCancel(
  occurrences: readonly SeriesOccurrenceState[],
  now: Date,
): string[] {
  return occurrences
    .filter((occurrence) => isFutureOpen(occurrence, now))
    .map((occurrence) => occurrence.id);
}

/**
 * Rimozione della regola: si chiudono le occorrenze future aperte tranne la
 * prossima, la più vicina a `now`, che resta come task una tantum.
 */
export function occurrencesToCancelOnRuleRemoval(
  occurrences: readonly SeriesOccurrenceState[],
  now: Date,
): string[] {
  const candidates = occurrences.filter((occurrence) => isFutureOpen(occurrence, now));

  let nextId: string | null = null;
  let nextAt = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const at = candidate.recurrenceAt?.getTime() ?? Number.POSITIVE_INFINITY;
    if (at < nextAt) {
      nextAt = at;
      nextId = candidate.id;
    }
  }

  return candidates
    .filter((occurrence) => occurrence.id !== nextId)
    .map((occurrence) => occurrence.id);
}
