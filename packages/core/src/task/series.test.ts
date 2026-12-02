import { describe, expect, it } from "vitest";

import { fromLocalDateTime, toLocalDateTime } from "./local-time";
import { generateOccurrences } from "./recurrence-generator";
import type { RecurrenceRule } from "./recurrence";
import type { LocalDate, Schedule } from "./schedule";
import {
  continuationRule,
  isFirstOccurrence,
  isTouched,
  occurrenceInstant,
  occurrencesToCancelOnRuleRemoval,
  occurrencesToCancelOnSeriesCancel,
  occurrencesToRemoveOnSplit,
  planRegeneration,
  planSeriesWindow,
  redefineSeries,
  seriesWindowEnd,
  SERIES_WINDOW_DAYS,
  slotKey,
  untilBefore,
  type RegenerationRow,
  type SeriesOccurrenceState,
} from "./series";

const ROME = "Europe/Rome";

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

const NOW = new Date("2026-03-16T09:00:00.000Z");

/** Schedule timed che parte dal giorno e dall'ora locali, con una durata in minuti. */
function timed(
  date: LocalDate,
  hours: number,
  minutes: number,
  durationMinutes: number,
  timeZone = ROME,
): Schedule {
  const timeMs = hours * HOUR_MS + minutes * MINUTE_MS;
  const start = fromLocalDateTime({ date, timeMs }, timeZone);
  return {
    allDay: false,
    from: start,
    to: new Date(start.getTime() + durationMinutes * MINUTE_MS),
    timeZone,
  };
}

/** Schedule all-day di un solo giorno, senza intervallo. */
function allDayPoint(date: LocalDate, timeZone = ROME): Schedule {
  return { allDay: true, from: null, to: date, timeZone };
}

function rule(overrides: Partial<RecurrenceRule> = {}): RecurrenceRule {
  return { freq: "weekly", interval: 1, byWeekday: [], end: null, ...overrides };
}

/** Date locali delle occorrenze pianificate, nella timezone dell'ancora. */
function startDates(occurrences: readonly { at: Date }[], timeZone = ROME): string[] {
  return occurrences.map((occurrence) => toLocalDateTime(occurrence.at, timeZone).date);
}

function occurrenceState(
  id: string,
  status: SeriesOccurrenceState["status"],
  recurrenceAt: Date | null,
): SeriesOccurrenceState {
  return { id, status, recurrenceAt };
}

describe("seriesWindowEnd", () => {
  it("è now più i giorni della finestra", () => {
    expect(seriesWindowEnd(NOW).getTime()).toBe(NOW.getTime() + SERIES_WINDOW_DAYS * 86_400_000);
  });
});

describe("occurrenceInstant", () => {
  it("per un timed è l'inizio, cioè la prima occorrenza del generatore", () => {
    const anchor = timed("2026-03-16", 10, 0, 60);
    const [first] = generateOccurrences(rule(), anchor, {
      from: occurrenceInstant(anchor),
      to: seriesWindowEnd(NOW),
    });

    expect(occurrenceInstant(anchor).getTime()).toBe(first?.at.getTime());
    expect(occurrenceInstant(anchor).toISOString()).toBe("2026-03-16T09:00:00.000Z");
  });

  it("per un all-day è la mezzanotte locale, cioè la prima occorrenza del generatore", () => {
    const anchor = allDayPoint("2026-03-16");
    const [first] = generateOccurrences(rule(), anchor, {
      from: occurrenceInstant(anchor),
      to: seriesWindowEnd(NOW),
    });

    expect(occurrenceInstant(anchor).getTime()).toBe(first?.at.getTime());
    expect(occurrenceInstant(anchor).toISOString()).toBe("2026-03-15T23:00:00.000Z");
  });

  it("per un all-day con intervallo parte dal primo giorno", () => {
    const anchor: Schedule = {
      allDay: true,
      from: "2026-03-16",
      to: "2026-03-18",
      timeZone: ROME,
    };

    expect(occurrenceInstant(anchor).toISOString()).toBe("2026-03-15T23:00:00.000Z");
  });
});

describe("planSeriesWindow", () => {
  it("weekly MO,WE da lunedì 10:00 a Roma: ogni lunedì e mercoledì in 30 giorni", () => {
    const plan = planSeriesWindow({
      rule: rule({ byWeekday: ["MO", "WE"] }),
      anchor: timed("2026-03-16", 10, 0, 60),
      existing: new Set(),
      now: NOW,
    });

    expect(startDates(plan.toCreate)).toEqual([
      "2026-03-16",
      "2026-03-18",
      "2026-03-23",
      "2026-03-25",
      "2026-03-30",
      "2026-04-01",
      "2026-04-06",
      "2026-04-08",
      "2026-04-13",
      "2026-04-15",
    ]);
    expect(plan.ended).toBe(false);
  });

  it("le occorrenze già presenti non vengono ricreate", () => {
    const full = planSeriesWindow({
      rule: rule({ byWeekday: ["MO", "WE"] }),
      anchor: timed("2026-03-16", 10, 0, 60),
      existing: new Set(),
      now: NOW,
    });
    const existing = new Set(
      full.toCreate.slice(0, 2).map((occurrence) => slotKey(occurrence.at, "Europe/Rome")),
    );

    const plan = planSeriesWindow({
      rule: rule({ byWeekday: ["MO", "WE"] }),
      anchor: timed("2026-03-16", 10, 0, 60),
      existing,
      now: NOW,
    });

    expect(plan.toCreate).toHaveLength(full.toCreate.length - 2);
    expect(plan.toCreate[0]?.at.getTime()).toBe(full.toCreate[2]?.at.getTime());
  });

  it("con COUNT=3 crea le tre occorrenze e chiude la serie", () => {
    const plan = planSeriesWindow({
      rule: rule({ byWeekday: ["MO", "WE"], end: { kind: "count", count: 3 } }),
      anchor: timed("2026-03-16", 10, 0, 60),
      existing: new Set(),
      now: NOW,
    });

    expect(startDates(plan.toCreate)).toEqual(["2026-03-16", "2026-03-18", "2026-03-23"]);
    expect(plan.ended).toBe(true);
  });

  it("con UNTIL dentro la finestra si ferma lì e chiude la serie", () => {
    const plan = planSeriesWindow({
      rule: rule({ byWeekday: ["MO", "WE"], end: { kind: "untilDate", until: "2026-03-25" } }),
      anchor: timed("2026-03-16", 10, 0, 60),
      existing: new Set(),
      now: NOW,
    });

    expect(startDates(plan.toCreate)).toEqual([
      "2026-03-16",
      "2026-03-18",
      "2026-03-23",
      "2026-03-25",
    ]);
    expect(plan.ended).toBe(true);
  });

  it("senza fine la serie non è mai finita", () => {
    const plan = planSeriesWindow({
      rule: rule({ freq: "daily" }),
      anchor: timed("2026-03-16", 10, 0, 60),
      existing: new Set(),
      now: NOW,
    });

    expect(plan.toCreate.length).toBeGreaterThan(0);
    expect(plan.ended).toBe(false);
  });

  it("un'ancora dopo la fine della finestra non crea nulla e non chiude la serie", () => {
    const plan = planSeriesWindow({
      rule: rule(),
      anchor: timed("2026-05-01", 10, 0, 60),
      existing: new Set(),
      now: NOW,
    });

    expect(plan.toCreate).toEqual([]);
    expect(plan.ended).toBe(false);
  });
});

describe("occurrencesToCancelOnRuleRemoval", () => {
  const occurrences: SeriesOccurrenceState[] = [
    occurrenceState("passata", "open", new Date("2026-03-10T09:00:00.000Z")),
    occurrenceState("prossima", "open", new Date("2026-03-18T09:00:00.000Z")),
    occurrenceState("dopo", "open", new Date("2026-03-23T09:00:00.000Z")),
    occurrenceState("in-corso", "in_progress", new Date("2026-03-19T09:00:00.000Z")),
    occurrenceState("chiusa", "completed", new Date("2026-03-20T09:00:00.000Z")),
    occurrenceState("senza-data", "open", null),
  ];

  it("tiene la prossima occorrenza aperta e futura, ignorando in corso, chiuse e passate", () => {
    expect(occurrencesToCancelOnRuleRemoval(occurrences, NOW)).toEqual(["dopo"]);
  });

  it("una serie senza occorrenze future aperte non cancella nulla", () => {
    expect(
      occurrencesToCancelOnRuleRemoval(
        [occurrenceState("passata", "open", new Date("2026-03-10T09:00:00.000Z"))],
        NOW,
      ),
    ).toEqual([]);
  });
});

describe("occurrencesToCancelOnSeriesCancel", () => {
  const occurrences: SeriesOccurrenceState[] = [
    occurrenceState("passata", "open", new Date("2026-03-10T09:00:00.000Z")),
    occurrenceState("prossima", "open", new Date("2026-03-18T09:00:00.000Z")),
    occurrenceState("dopo", "open", new Date("2026-03-23T09:00:00.000Z")),
    occurrenceState("in-corso", "in_progress", new Date("2026-03-19T09:00:00.000Z")),
    occurrenceState("chiusa", "cancelled", new Date("2026-03-24T09:00:00.000Z")),
    occurrenceState("senza-data", "open", null),
  ];

  it("prende tutte le occorrenze aperte e future, compresa la prossima", () => {
    expect(occurrencesToCancelOnSeriesCancel(occurrences, NOW)).toEqual(["prossima", "dopo"]);
  });
});

describe("isTouched", () => {
  const untouched = { isException: false, status: "open" as const, hasHistory: false };

  it("un'occorrenza aperta, senza storia e non modificata è una proiezione della regola", () => {
    expect(isTouched(untouched)).toBe(false);
  });

  it.each([
    ["un'Exception", { ...untouched, isException: true }],
    ["un'occorrenza in corso", { ...untouched, status: "in_progress" as const }],
    ["un'occorrenza completata", { ...untouched, status: "completed" as const }],
    ["un'occorrenza saltata", { ...untouched, status: "skipped" as const }],
    ["un'occorrenza cancellata", { ...untouched, status: "cancelled" as const }],
    ["un'occorrenza riaperta dopo un completamento", { ...untouched, hasHistory: true }],
  ])("%s è toccata", (_label, occurrence) => {
    expect(isTouched(occurrence)).toBe(true);
  });
});

/** Righe come le materializza la definizione, tutte non toccate. */
function rowsFrom(definition: { rule: RecurrenceRule; anchor: Schedule }): RegenerationRow[] {
  return generateOccurrences(definition.rule, definition.anchor, {
    from: occurrenceInstant(definition.anchor),
    to: seriesWindowEnd(NOW),
  }).map((occurrence, index) => ({
    id: `occ-${index}`,
    recurrenceAt: occurrence.at,
    touched: false,
    schedule: occurrence.schedule,
  }));
}

function slotOf(row: RegenerationRow): LocalDate {
  if (row.recurrenceAt === null) throw new Error("Occorrenza senza slot.");
  return slotKey(row.recurrenceAt, ROME);
}

function rowOn(rows: readonly RegenerationRow[], date: LocalDate): RegenerationRow {
  const row = rows.find((candidate) => slotOf(candidate) === date);
  if (!row) throw new Error(`Nessuna occorrenza il ${date}`);
  return row;
}

/** Giorno della settimana locale: 1 = lunedì. */
function weekdayOf(date: LocalDate): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

describe("redefineSeries", () => {
  // Lunedì 16 marzo 2026, 10:00 a Roma: lun/mer/ven.
  const weekly = {
    rule: rule({ byWeekday: ["MO", "WE", "FR"] }),
    anchor: timed("2026-03-16", 10, 0, 60),
  };

  it("lun/mer/ven con il mercoledì portato a giovedì dà lun/gio/ven, ancora ferma", () => {
    const definition = redefineSeries({
      current: weekly,
      edited: timed("2026-03-18", 10, 0, 60),
      next: timed("2026-03-19", 10, 0, 60),
      requestedRule: null,
    });

    expect(definition.rule.byWeekday).toEqual(["MO", "TH", "FR"]);
    expect(definition.anchor).toEqual(weekly.anchor);
  });

  it("un cambio d'orario vale per l'ancora e lascia i giorni", () => {
    const definition = redefineSeries({
      current: weekly,
      edited: timed("2026-03-18", 10, 0, 60),
      next: timed("2026-03-18", 11, 30, 30),
      requestedRule: null,
    });

    expect(definition.rule).toEqual(weekly.rule);
    expect(definition.anchor).toEqual(timed("2026-03-16", 11, 30, 30));
  });

  it("per le altre frequenze sposta l'ancora dello stesso scarto", () => {
    const monthly = { rule: rule({ freq: "monthly" }), anchor: allDayPoint("2026-01-15") };

    const definition = redefineSeries({
      current: monthly,
      edited: allDayPoint("2026-03-15"),
      next: allDayPoint("2026-03-17"),
      requestedRule: null,
    });

    expect(definition).toEqual({ rule: monthly.rule, anchor: allDayPoint("2026-01-17") });
  });

  it("una regola nuova vale così com'è", () => {
    const daily = rule({ freq: "daily", interval: 2 });
    const definition = redefineSeries({
      current: weekly,
      edited: timed("2026-03-18", 10, 0, 60),
      next: timed("2026-03-18", 10, 0, 60),
      requestedRule: daily,
    });

    expect(definition).toEqual({ rule: daily, anchor: weekly.anchor });
  });
});

describe("planRegeneration", () => {
  const current = {
    rule: rule({ byWeekday: ["MO", "WE", "FR"] }),
    anchor: timed("2026-03-16", 10, 0, 60),
  };

  it("lun/mer/ven → lun/gio/ven: i mercoledì non toccati spariscono, i giovedì nascono", () => {
    const rows = rowsFrom(current).map((row) =>
      slotOf(row) === "2026-03-25" ? { ...row, touched: true } : row,
    );
    const definition = { rule: rule({ byWeekday: ["MO", "TH", "FR"] }), anchor: current.anchor };

    const plan = planRegeneration({ definition, rows, blockedSlots: new Set(), now: NOW });

    const removedDates = rows.filter((row) => plan.toRemove.includes(row.id)).map(slotOf);
    const createdDates = plan.toCreate.map((occurrence) => slotKey(occurrence.at, ROME));

    expect(removedDates.length).toBeGreaterThan(0);
    expect(removedDates.every((date) => weekdayOf(date) === 3)).toBe(true);
    expect(removedDates).not.toContain("2026-03-25");
    expect(createdDates.every((date) => weekdayOf(date) === 4)).toBe(true);
    expect(createdDates).toContain("2026-03-19");
    expect(plan.toUpdate).toEqual([]);
  });

  it("un cambio d'orario aggiorna le future non toccate e lascia l'Exception", () => {
    const rows = rowsFrom(current).map((row) =>
      slotOf(row) === "2026-03-20" ? { ...row, touched: true } : row,
    );
    const definition = { rule: current.rule, anchor: timed("2026-03-16", 11, 0, 60) };

    const plan = planRegeneration({ definition, rows, blockedSlots: new Set(), now: NOW });

    const future = rows.filter(
      (row) => !row.touched && row.recurrenceAt !== null && row.recurrenceAt > NOW,
    );
    expect(plan.toCreate).toEqual([]);
    expect(plan.toRemove).toEqual([]);
    expect(plan.toUpdate.map((update) => update.id).toSorted()).toEqual(
      future.map((row) => row.id).toSorted(),
    );
    expect(plan.toUpdate.map((update) => update.id)).not.toContain(rowOn(rows, "2026-03-20").id);
  });

  it("una seconda rigenerazione con la stessa definizione non cambia nulla", () => {
    const plan = planRegeneration({
      definition: current,
      rows: rowsFrom(current),
      blockedSlots: new Set(),
      now: NOW,
    });

    expect(plan).toMatchObject({ toCreate: [], toUpdate: [], toRemove: [] });
  });

  it("l'occorrenza modificata conserva la propria identità nello slot nuovo", () => {
    const rows = rowsFrom(current);
    const wednesday = rowOn(rows, "2026-03-18");
    const definition = { rule: rule({ byWeekday: ["MO", "TH", "FR"] }), anchor: current.anchor };

    const plan = planRegeneration({
      definition,
      rows,
      blockedSlots: new Set(),
      now: NOW,
      prefer: { id: wednesday.id, slot: "2026-03-19" },
    });

    expect(plan.toRemove).not.toContain(wednesday.id);
    const moved = plan.toUpdate.find((update) => update.id === wednesday.id);
    expect(moved && slotKey(moved.occurrence.at, ROME)).toBe("2026-03-19");
  });

  it("gli slot di un altro Task della serie non generano", () => {
    const rows = rowsFrom(current).filter((row) => slotOf(row) !== "2026-03-23");

    const plan = planRegeneration({
      definition: current,
      rows,
      blockedSlots: new Set(["2026-03-23"]),
      now: NOW,
    });

    expect(plan.toCreate).toEqual([]);
  });
});

describe("confini dello split", () => {
  const definition = { rule: rule({ freq: "daily" }), anchor: timed("2026-03-10", 10, 0, 60) };
  // Il 14 marzo è in ritardo rispetto a NOW (16 marzo): lo split vale anche lì.
  const rows: RegenerationRow[] = rowsFrom(definition).map((row) => ({
    ...row,
    id: slotOf(row),
    touched: slotOf(row) === "2026-03-16",
  }));
  const overdue = rowOn(rows, "2026-03-14");
  const splitAt = overdue.recurrenceAt ?? NOW;

  it("la regola vecchia finisce il giorno prima di X", () => {
    expect(untilBefore(splitAt, ROME)).toEqual({ kind: "untilDate", until: "2026-03-13" });
  });

  it("su un'occorrenza in ritardo toglie X e le non toccate successive, non le toccate", () => {
    const removed = occurrencesToRemoveOnSplit(rows, splitAt);

    expect(removed[0]).toBe("2026-03-14");
    expect(removed).not.toContain("2026-03-13");
    expect(removed).not.toContain("2026-03-16");
    expect(removed).toContain("2026-03-17");
  });

  it("la prima occorrenza non si divide", () => {
    expect(isFirstOccurrence(definition.anchor, occurrenceInstant(definition.anchor))).toBe(true);
    expect(isFirstOccurrence(definition.anchor, splitAt)).toBe(false);
  });

  it("con COUNT il Task nuovo riceve le occorrenze che restavano", () => {
    const counted = {
      ...definition,
      rule: rule({ freq: "daily", end: { kind: "count", count: 10 } }),
    };

    expect(continuationRule(counted, splitAt).end).toEqual({ kind: "count", count: 6 });
    expect(continuationRule(definition, splitAt)).toBe(definition.rule);
  });
});
