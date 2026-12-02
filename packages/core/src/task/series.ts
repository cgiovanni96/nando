import type { TaskStatus } from "./domain";
import { addDays, daysBetween, fromLocalDateTime, isoWeekday, toLocalDateTime } from "./local-time";
import {
  serializeRecurrenceRule,
  WEEKDAYS,
  type RecurrenceEnd,
  type RecurrenceRule,
} from "./recurrence";
import { generateOccurrences, type GeneratedOccurrence } from "./recurrence-generator";
import { localDate, type LocalDate, type Schedule } from "./schedule";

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
 * `seriesWindowEnd(now)`, meno gli slot già occupati (`existing` = giorni
 * locali, vedi `slotKey`). Lo slot e non l'istante: dopo un cambio d'orario
 * della serie le occorrenze passate restano all'ora vecchia e non vanno
 * ricreate all'ora nuova. La serie è finita solo con una fine esplicita
 * (`COUNT` o `UNTIL`) e nessuna occorrenza dopo la finestra.
 */
export function planSeriesWindow(input: {
  rule: RecurrenceRule;
  anchor: Schedule;
  existing: ReadonlySet<LocalDate>;
  now: Date;
}): SeriesPlan {
  const windowEnd = seriesWindowEnd(input.now);

  const generated = generateOccurrences(input.rule, input.anchor, {
    from: occurrenceInstant(input.anchor),
    to: windowEnd,
  });
  const timeZone = input.anchor.timeZone;
  const toCreate = generated.filter(
    (occurrence) => !input.existing.has(slotKey(occurrence.at, timeZone)),
  );

  return { toCreate, ended: ruleEnded(input.rule, input.anchor, input.now) };
}

/**
 * La regola è finita quando ha una fine esplicita (`COUNT` o `UNTIL`) e non
 * genera più nulla dopo la finestra. Senza fine non lo è mai, e la ricerca si
 * ferma subito; con una fine termina sempre, perché COUNT e UNTIL esauriscono.
 */
export function ruleEnded(rule: RecurrenceRule, anchor: Schedule, now: Date): boolean {
  if (rule.end === null) return false;

  const afterWindow = generateOccurrences(rule, anchor, {
    from: seriesWindowEnd(now),
    to: MAX_INSTANT,
  });
  return afterWindow.length === 0;
}

/**
 * Slot dell'occorrenza nella serie: il giorno locale del suo `recurrenceAt`.
 * La regola genera al più un'occorrenza per giorno, quindi lo slot identifica
 * l'occorrenza anche quando l'orario della serie cambia.
 */
export function slotKey(at: Date, timeZone: string): LocalDate {
  return localDate(at, timeZone);
}

/** Giorno locale d'inizio: il `from` se c'è, altrimenti la scadenza. */
export function scheduleStartLocalDate(schedule: Schedule): LocalDate {
  if (schedule.allDay) return schedule.from ?? schedule.to;
  return toLocalDateTime(schedule.from ?? schedule.to, schedule.timeZone).date;
}

/**
 * Lo Schedule di `template` spostato al giorno locale `date`: stessa forma
 * (all-day o orario, intervallo o punto), stessa ora locale e stesso scarto in
 * giorni fra inizio e scadenza. È la forma che il generatore replica.
 */
export function scheduleOnDate(template: Schedule, date: LocalDate): Schedule {
  const templateDate = scheduleStartLocalDate(template);

  if (template.allDay) {
    return {
      allDay: true,
      from: template.from === null ? null : date,
      to: addDays(date, daysBetween(templateDate, template.to)),
      timeZone: template.timeZone,
    };
  }

  const timeZone = template.timeZone;
  const start = toLocalDateTime(template.from ?? template.to, timeZone);
  const due = toLocalDateTime(template.to, timeZone);
  const to = fromLocalDateTime(
    { date: addDays(date, daysBetween(start.date, due.date)), timeMs: due.timeMs },
    timeZone,
  );

  return {
    allDay: false,
    from:
      template.from === null ? null : fromLocalDateTime({ date, timeMs: start.timeMs }, timeZone),
    to,
    timeZone,
  };
}

/** Chiave stabile di uno Schedule, per confrontarne due. */
export function scheduleKey(schedule: Schedule | null): string {
  if (!schedule) return "none";

  const from = schedule.from instanceof Date ? schedule.from.toISOString() : schedule.from;
  const to = schedule.to instanceof Date ? schedule.to.toISOString() : schedule.to;
  return [schedule.allDay, from, to, schedule.timeZone].join("|");
}

function weekdayOf(date: LocalDate): (typeof WEEKDAYS)[number] {
  return WEEKDAYS[isoWeekday(date) - 1] ?? "MO";
}

/** Definizione di una serie: la regola e l'ancora da cui conta. */
export type SeriesDefinition = { rule: RecurrenceRule; anchor: Schedule };

/**
 * «Tutta la serie» (ADR-0029): ricava la nuova definizione dalla modifica di
 * un'occorrenza, che passa dallo Schedule `edited` a `next`.
 *
 * - Con una regola nuova (`requestedRule` diverso), quella vale così com'è e
 *   l'ancora si sposta dello stesso scarto in giorni dell'occorrenza.
 * - Su una serie settimanale con `BYDAY`, spostare l'occorrenza a un altro
 *   giorno sostituisce solo il suo giorno: lun/mer/ven con il mercoledì portato
 *   a giovedì dà lun/gio/ven. L'ancora resta nel suo giorno.
 * - Per le altre frequenze si sposta l'ancora.
 *
 * In ogni caso l'ancora prende la forma di `next`: orario, all-day e durata.
 */
export function redefineSeries(input: {
  current: SeriesDefinition;
  edited: Schedule;
  next: Schedule;
  requestedRule: RecurrenceRule | null;
}): SeriesDefinition {
  const { current, edited, next, requestedRule } = input;
  const editedDate = scheduleStartLocalDate(edited);
  const nextDate = scheduleStartLocalDate(next);
  const shift = daysBetween(editedDate, nextDate);
  const anchorDate = scheduleStartLocalDate(current.anchor);

  const ruleChanged =
    requestedRule !== null &&
    serializeRecurrenceRule(requestedRule) !== serializeRecurrenceRule(current.rule);

  if (
    !ruleChanged &&
    current.rule.freq === "weekly" &&
    current.rule.byWeekday.length > 0 &&
    shift !== 0
  ) {
    const from = weekdayOf(editedDate);
    const to = weekdayOf(nextDate);
    const days = new Set(current.rule.byWeekday.filter((day) => day !== from));
    days.add(to);

    return {
      rule: {
        ...current.rule,
        byWeekday: WEEKDAYS.filter((day) => days.has(day)),
      },
      anchor: scheduleOnDate(next, anchorDate),
    };
  }

  return {
    rule: ruleChanged ? requestedRule : current.rule,
    anchor: scheduleOnDate(next, addDays(anchorDate, shift)),
  };
}

/**
 * Occorrenza toccata (ADR-0029): non è più come la regola l'ha generata. È
 * un'Exception, è `in_progress` o chiusa, oppure ha storia (un Completion,
 * anche rettificato). Solo le occorrenze future non toccate sono una
 * proiezione della regola e si possono rigenerare.
 */
export function isTouched(occurrence: {
  isException: boolean;
  status: TaskStatus;
  hasHistory: boolean;
}): boolean {
  return occurrence.isException || occurrence.status !== "open" || occurrence.hasHistory;
}

/** Occorrenza come la legge il piano di rigenerazione. */
export type RegenerationRow = {
  id: string;
  recurrenceAt: Date | null;
  touched: boolean;
  schedule: Schedule | null;
};

export type RegenerationPlan = {
  toCreate: GeneratedOccurrence[];
  toUpdate: { id: string; occurrence: GeneratedOccurrence }[];
  toRemove: string[];
  ended: boolean;
};

/**
 * Rigenerazione di «Tutta la serie»: solo le occorrenze future e non toccate
 * seguono la nuova definizione. Si accoppiano per slot alle occorrenze
 * generate dopo `now` dentro la finestra: quelle accoppiate si aggiornano, le
 * generate senza coppia si creano, le rimaste senza coppia si rimuovono.
 *
 * Uno slot occupato da un'occorrenza passata o toccata, o da `blockedSlots`
 * (le occorrenze di un altro Task della stessa serie), non genera nulla.
 * `prefer` accoppia l'occorrenza modificata al suo slot nuovo, così conserva
 * la propria identità invece di essere rimossa e ricreata.
 */
export function planRegeneration(input: {
  definition: SeriesDefinition;
  rows: readonly RegenerationRow[];
  blockedSlots: ReadonlySet<LocalDate>;
  now: Date;
  prefer?: { id: string; slot: LocalDate };
}): RegenerationPlan {
  const { rule, anchor } = input.definition;
  const timeZone = anchor.timeZone;
  const nowMs = input.now.getTime();

  // La rigenerazione arriva almeno al giorno dopo l'ultima occorrenza
  // esistente: un'occorrenza in fondo alla finestra che con l'orario nuovo la
  // supera di poco si aggiorna, invece di sparire e rinascere al giro dopo.
  let windowEndMs = seriesWindowEnd(input.now).getTime();
  for (const row of input.rows) {
    if (row.recurrenceAt) windowEndMs = Math.max(windowEndMs, row.recurrenceAt.getTime() + DAY_MS);
  }

  const generated = generateOccurrences(rule, anchor, {
    from: occurrenceInstant(anchor),
    to: new Date(windowEndMs),
  }).filter((occurrence) => occurrence.at.getTime() > nowMs);

  const kept = new Set(input.blockedSlots);
  const free = new Map<LocalDate, RegenerationRow>();
  const toRemove: string[] = [];

  for (const row of input.rows) {
    const at = row.recurrenceAt;
    if (at === null) continue;

    if (row.touched || at.getTime() <= nowMs) {
      kept.add(slotKey(at, timeZone));
      continue;
    }

    const slot = slotKey(at, timeZone);
    if (free.has(slot)) toRemove.push(row.id);
    else free.set(slot, row);
  }

  const preferred = input.prefer
    ? [...free.entries()].find(([, row]) => row.id === input.prefer?.id)
    : undefined;
  if (preferred && input.prefer) {
    free.delete(preferred[0]);
    const displaced = free.get(input.prefer.slot);
    if (displaced) toRemove.push(displaced.id);
    free.set(input.prefer.slot, preferred[1]);
  }

  const toCreate: GeneratedOccurrence[] = [];
  const toUpdate: RegenerationPlan["toUpdate"] = [];

  for (const occurrence of generated) {
    const slot = slotKey(occurrence.at, timeZone);
    if (kept.has(slot)) continue;

    const row = free.get(slot);
    if (!row) {
      toCreate.push(occurrence);
      continue;
    }

    free.delete(slot);
    const sameInstant = row.recurrenceAt?.getTime() === occurrence.at.getTime();
    if (!sameInstant || scheduleKey(row.schedule) !== scheduleKey(occurrence.schedule)) {
      toUpdate.push({ id: row.id, occurrence });
    }
  }

  for (const row of free.values()) toRemove.push(row.id);

  return { toCreate, toUpdate, toRemove, ended: ruleEnded(rule, anchor, input.now) };
}

/** Lo split sulla prima occorrenza è «Tutta la serie»: non c'è nulla prima. */
export function isFirstOccurrence(anchor: Schedule, recurrenceAt: Date): boolean {
  return recurrenceAt.getTime() <= occurrenceInstant(anchor).getTime();
}

/**
 * Fine della regola vecchia in uno split: il giorno prima dello slot
 * dell'occorrenza scelta. UNTIL è inclusivo e la regola genera al più
 * un'occorrenza al giorno, quindi la regola si ferma subito prima di X.
 */
export function untilBefore(recurrenceAt: Date, timeZone: string): RecurrenceEnd {
  return { kind: "untilDate", until: addDays(slotKey(recurrenceAt, timeZone), -1) };
}

/**
 * Le occorrenze che uno split toglie al Task vecchio: quelle non toccate con
 * slot da X in poi, X compresa, passate o future. Le toccate restano.
 */
export function occurrencesToRemoveOnSplit(
  rows: readonly RegenerationRow[],
  splitAt: Date,
): string[] {
  return rows
    .filter(
      (row) =>
        !row.touched &&
        row.recurrenceAt !== null &&
        row.recurrenceAt.getTime() >= splitAt.getTime(),
    )
    .map((row) => row.id);
}

/**
 * Regola del Task nuovo di uno split senza una regola esplicita: la stessa,
 * e con `COUNT` le occorrenze che restavano da X in poi, almeno una.
 */
export function continuationRule(definition: SeriesDefinition, splitAt: Date): RecurrenceRule {
  const { rule, anchor } = definition;
  if (rule.end?.kind !== "count") return rule;

  const before = generateOccurrences(rule, anchor, {
    from: occurrenceInstant(anchor),
    to: splitAt,
  }).length;

  return { ...rule, end: { kind: "count", count: Math.max(rule.end.count - before, 1) } };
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
