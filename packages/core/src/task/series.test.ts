import { describe, expect, it } from "vitest";

import { fromLocalDateTime, toLocalDateTime } from "./local-time";
import { generateOccurrences } from "./recurrence-generator";
import type { RecurrenceRule } from "./recurrence";
import type { LocalDate, Schedule } from "./schedule";
import {
  occurrenceInstant,
  occurrencesToCancelOnRuleRemoval,
  occurrencesToCancelOnSeriesCancel,
  planSeriesWindow,
  seriesWindowEnd,
  SERIES_WINDOW_DAYS,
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
      full.toCreate.slice(0, 2).map((occurrence) => occurrence.at.getTime()),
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
