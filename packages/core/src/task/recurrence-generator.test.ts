import { test } from "@fast-check/vitest";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { addDays, fromLocalDateTime, toLocalDateTime } from "./local-time";
import {
  WEEKDAYS,
  type RecurrenceEnd,
  type RecurrenceFrequency,
  type RecurrenceRule,
} from "./recurrence";
import { generateOccurrences } from "./recurrence-generator";
import type { LocalDate, Schedule } from "./schedule";

const ROME = "Europe/Rome";
const NEW_YORK = "America/New_York";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

/** Millisecondi dalla mezzanotte locale per un orario dell'orologio. */
function timeOfDay(hours: number, minutes = 0): number {
  return hours * HOUR_MS + minutes * MINUTE_MS;
}

/** Schedule timed che parte dal giorno e dall'ora locali, con una durata in minuti. */
function timed(
  date: LocalDate,
  hours: number,
  minutes: number,
  durationMinutes: number,
  timeZone = ROME,
): Schedule {
  const start = fromLocalDateTime({ date, timeMs: timeOfDay(hours, minutes) }, timeZone);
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

function rule(
  freq: RecurrenceFrequency,
  overrides: Partial<Omit<RecurrenceRule, "freq">> = {},
): RecurrenceRule {
  return { freq, interval: 1, byWeekday: [], end: null, ...overrides };
}

/** Date locali d'inizio delle occorrenze, nella timezone data. */
function startDates(occurrences: readonly { at: Date }[], timeZone = ROME): string[] {
  return occurrences.map((occurrence) => toLocalDateTime(occurrence.at, timeZone).date);
}

/** Istante d'inizio dell'ancora, calcolato come lo definisce il generatore. */
function anchorStartAt(anchor: Schedule): Date {
  return anchor.allDay
    ? fromLocalDateTime({ date: anchor.from ?? anchor.to, timeMs: 0 }, anchor.timeZone)
    : (anchor.from ?? anchor.to);
}

describe("generateOccurrences", () => {
  it("monthly: da un'ancora il 31 cade sull'ultimo giorno del mese, sempre alle 10:00 locali", () => {
    const occurrences = generateOccurrences(rule("monthly"), timed("2026-01-31", 10, 0, 60), {
      from: new Date("2026-02-01T00:00:00Z"),
      to: new Date("2026-05-01T00:00:00Z"),
    });

    expect(startDates(occurrences)).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"]);
    for (const occurrence of occurrences) {
      expect(toLocalDateTime(occurrence.at, ROME).timeMs).toBe(timeOfDay(10));
      expect(occurrence.schedule.allDay).toBe(false);
      if (!occurrence.schedule.allDay) {
        expect(toLocalDateTime(occurrence.schedule.to, ROME).timeMs).toBe(timeOfDay(11));
      }
    }
  });

  it("yearly: da un'ancora bisestile il 29 febbraio resta sull'ultimo giorno del mese", () => {
    const occurrences = generateOccurrences(rule("yearly"), allDayPoint("2028-02-29"), {
      from: new Date("2029-01-01T00:00:00Z"),
      to: new Date("2033-01-01T00:00:00Z"),
    });

    expect(startDates(occurrences)).toEqual([
      "2029-02-28",
      "2030-02-28",
      "2031-02-28",
      "2032-02-29",
    ]);
    for (const occurrence of occurrences) {
      expect(occurrence.schedule.allDay).toBe(true);
      if (occurrence.schedule.allDay) {
        expect(occurrence.schedule.to).toBe(toLocalDateTime(occurrence.at, ROME).date);
      }
    }
  });

  it("weekly: le 10:00–11:00 restano tali attraverso il cambio d'ora di marzo", () => {
    const occurrences = generateOccurrences(rule("weekly"), timed("2026-03-16", 10, 0, 60), {
      from: new Date("2026-03-16T00:00:00Z"),
      to: new Date("2026-04-07T00:00:00Z"),
    });

    expect(startDates(occurrences)).toEqual([
      "2026-03-16",
      "2026-03-23",
      "2026-03-30",
      "2026-04-06",
    ]);
    // Prima del cambio l'inizio è alle 09:00 UTC, dopo alle 08:00 UTC.
    expect(occurrences.map((occurrence) => occurrence.at.getUTCHours())).toEqual([9, 9, 8, 8]);
    for (const occurrence of occurrences) {
      expect(toLocalDateTime(occurrence.at, ROME).timeMs).toBe(timeOfDay(10));
      expect(occurrence.schedule.allDay).toBe(false);
      if (!occurrence.schedule.allDay) {
        expect(toLocalDateTime(occurrence.schedule.to, ROME).timeMs).toBe(timeOfDay(11));
      }
    }
  });

  it("weekly: le 10:00–11:00 restano tali attraverso il cambio d'ora di ottobre", () => {
    const occurrences = generateOccurrences(rule("weekly"), timed("2026-10-19", 10, 0, 60), {
      from: new Date("2026-10-19T00:00:00Z"),
      to: new Date("2026-11-10T00:00:00Z"),
    });

    expect(startDates(occurrences)).toEqual([
      "2026-10-19",
      "2026-10-26",
      "2026-11-02",
      "2026-11-09",
    ]);
    // Prima del cambio l'inizio è alle 08:00 UTC, dopo alle 09:00 UTC.
    expect(occurrences.map((occurrence) => occurrence.at.getUTCHours())).toEqual([8, 9, 9, 9]);
    for (const occurrence of occurrences) {
      expect(toLocalDateTime(occurrence.at, ROME).timeMs).toBe(timeOfDay(10));
      expect(occurrence.schedule.allDay).toBe(false);
      if (!occurrence.schedule.allDay) {
        expect(toLocalDateTime(occurrence.schedule.to, ROME).timeMs).toBe(timeOfDay(11));
      }
    }
  });

  it("weekly BYDAY: ancora di mercoledì, poi giovedì, poi lunedì e giovedì due settimane dopo", () => {
    const occurrences = generateOccurrences(
      rule("weekly", { interval: 2, byWeekday: ["MO", "TH"] }),
      timed("2026-03-18", 10, 0, 60),
      { from: new Date("2026-03-18T00:00:00Z"), to: new Date("2026-04-10T00:00:00Z") },
    );

    expect(startDates(occurrences)).toEqual([
      "2026-03-18",
      "2026-03-19",
      "2026-03-30",
      "2026-04-02",
    ]);
  });

  it("COUNT conta anche le occorrenze prima della finestra: ne torna solo la terza", () => {
    const occurrences = generateOccurrences(
      rule("daily", { end: { kind: "count", count: 3 } }),
      timed("2026-03-16", 10, 0, 60),
      { from: new Date("2026-03-17T12:00:00Z"), to: new Date("2026-04-01T00:00:00Z") },
    );

    expect(startDates(occurrences)).toEqual(["2026-03-18"]);
  });

  it("una finestra che esclude l'ancora non la restituisce", () => {
    const occurrences = generateOccurrences(rule("daily"), timed("2026-03-16", 10, 0, 60), {
      from: new Date("2026-03-16T09:00:00.001Z"),
      to: new Date("2026-03-20T00:00:00Z"),
    });

    expect(startDates(occurrences)).toEqual(["2026-03-17", "2026-03-18", "2026-03-19"]);
  });

  it("una finestra vuota non restituisce nulla", () => {
    expect(
      generateOccurrences(rule("daily"), timed("2026-03-16", 10, 0, 60), {
        from: new Date("2026-03-16T10:00:00Z"),
        to: new Date("2026-03-16T10:00:00Z"),
      }),
    ).toEqual([]);
  });
});

const MIN_DATE = new Date("2020-01-01T00:00:00.000Z");
const MAX_START_DATE = new Date("2035-12-31T00:00:00.000Z");
const MAX_UNTIL_DATE = new Date("2060-12-31T00:00:00.000Z");

const startDateArb: fc.Arbitrary<LocalDate> = fc
  .date({ min: MIN_DATE, max: MAX_START_DATE, noInvalidDate: true })
  .map((date) => date.toISOString().slice(0, 10));

const untilDateArb: fc.Arbitrary<LocalDate> = fc
  .date({ min: MIN_DATE, max: MAX_UNTIL_DATE, noInvalidDate: true })
  .map((date) => date.toISOString().slice(0, 10));

const untilInstantArb: fc.Arbitrary<Date> = fc
  .date({ min: MIN_DATE, max: new Date("2060-12-31T23:59:59.999Z"), noInvalidDate: true })
  .map((date) => new Date(Math.floor(date.getTime() / 1000) * 1000));

const zoneArb = fc.constantFrom("UTC", ROME, NEW_YORK);

const allDayAnchorArb: fc.Arbitrary<Schedule> = fc
  .record({
    date: startDateArb,
    span: fc.integer({ min: 0, max: 3 }),
    timeZone: zoneArb,
  })
  .map((input): Schedule =>
    input.span === 0
      ? { allDay: true, from: null, to: input.date, timeZone: input.timeZone }
      : {
          allDay: true,
          from: input.date,
          to: addDays(input.date, input.span),
          timeZone: input.timeZone,
        },
  );

// Fra le 04:00 e le 23:00 l'ora locale non cade mai in un buco o in una piega DST.
const timedAnchorArb: fc.Arbitrary<Schedule> = fc
  .record({
    date: startDateArb,
    minuteOfDay: fc.integer({ min: 4 * 60, max: 23 * 60 + 59 }),
    durationMinutes: fc.integer({ min: 15, max: 240 }),
    timeZone: zoneArb,
  })
  .map((input): Schedule => {
    const start = fromLocalDateTime(
      { date: input.date, timeMs: input.minuteOfDay * MINUTE_MS },
      input.timeZone,
    );
    return {
      allDay: false,
      from: start,
      to: new Date(start.getTime() + input.durationMinutes * MINUTE_MS),
      timeZone: input.timeZone,
    };
  });

const anchorArb = fc.oneof(allDayAnchorArb, timedAnchorArb);

const frequencyArb = fc.constantFrom<RecurrenceFrequency>("daily", "weekly", "monthly", "yearly");

const countEndArb: fc.Arbitrary<RecurrenceEnd> = fc.record({
  kind: fc.constant("count" as const),
  count: fc.integer({ min: 1, max: 12 }),
});

const untilEndArb: fc.Arbitrary<RecurrenceEnd> = fc.oneof(
  untilDateArb.map((until): RecurrenceEnd => ({ kind: "untilDate", until })),
  untilInstantArb.map((until): RecurrenceEnd => ({ kind: "untilInstant", until })),
);

const anyEndArb: fc.Arbitrary<RecurrenceEnd | null> = fc.oneof(
  fc.constant<RecurrenceEnd | null>(null),
  countEndArb,
  untilEndArb,
);

function ruleArb(end: fc.Arbitrary<RecurrenceEnd | null>): fc.Arbitrary<RecurrenceRule> {
  return fc
    .record({
      freq: frequencyArb,
      interval: fc.integer({ min: 1, max: 3 }),
      byWeekday: fc.subarray([...WEEKDAYS]),
      end,
    })
    .map((input): RecurrenceRule => ({
      freq: input.freq,
      interval: input.interval,
      byWeekday:
        input.freq === "weekly"
          ? input.byWeekday.toSorted((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b))
          : [],
      end: input.end,
    }));
}

const baseRuleArb = ruleArb(fc.constant<RecurrenceEnd | null>(null));

describe("generateOccurrences (proprietà)", () => {
  test.prop([ruleArb(anyEndArb), anchorArb], { numRuns: 100 })(
    "le occorrenze sono strettamente crescenti e senza duplicati",
    (input, anchor) => {
      const anchorAt = anchorStartAt(anchor);
      const occurrences = generateOccurrences(input, anchor, {
        from: new Date(anchorAt.getTime() - DAY_MS),
        to: new Date(anchorAt.getTime() + 60 * DAY_MS),
      });
      const times = occurrences.map((occurrence) => occurrence.at.getTime());

      expect(times).toEqual(times.toSorted((a, b) => a - b));
      expect(new Set(times).size).toBe(times.length);
    },
  );

  test.prop([ruleArb(countEndArb), anchorArb], { numRuns: 100 })(
    "con COUNT=N su una finestra di 50 anni si ottengono esattamente N occorrenze",
    (input, anchor) => {
      const from = anchorStartAt(anchor);
      const occurrences = generateOccurrences(input, anchor, {
        from,
        to: new Date(from.getTime() + 50 * 365 * DAY_MS),
      });

      expect(occurrences).toHaveLength(input.end?.kind === "count" ? input.end.count : 0);
    },
  );

  test.prop(
    [
      baseRuleArb,
      anchorArb,
      fc.integer({ min: -30, max: 400 }),
      fc.constantFrom("date", "instant"),
    ],
    { numRuns: 100 },
  )("nessuna occorrenza inizia dopo UNTIL", (base, anchor, offsetDays, kind) => {
    const startAt = anchorStartAt(anchor);
    const startDate = toLocalDateTime(startAt, anchor.timeZone).date;
    const end =
      kind === "date"
        ? { kind: "untilDate" as const, until: addDays(startDate, offsetDays) }
        : {
            kind: "untilInstant" as const,
            until: new Date(startAt.getTime() + offsetDays * DAY_MS),
          };
    const input: RecurrenceRule = { ...base, end };
    const occurrences = generateOccurrences(input, anchor, {
      from: startAt,
      to: new Date(startAt.getTime() + 60 * DAY_MS),
    });

    if (end.kind === "untilDate") {
      for (const occurrence of occurrences) {
        expect(toLocalDateTime(occurrence.at, anchor.timeZone).date <= end.until).toBe(true);
      }
    } else {
      for (const occurrence of occurrences) {
        expect(occurrence.at.getTime()).toBeLessThanOrEqual(end.until.getTime());
      }
    }
  });

  test.prop([ruleArb(anyEndArb), timedAnchorArb], { numRuns: 100 })(
    "un'ancora timed tra le 04:00 e le 23:00 mantiene l'ora locale del giorno",
    (input, anchor) => {
      const startAt = anchorStartAt(anchor);
      const expectedTimeMs = toLocalDateTime(startAt, anchor.timeZone).timeMs;
      const occurrences = generateOccurrences(input, anchor, {
        from: startAt,
        to: new Date(startAt.getTime() + 60 * DAY_MS),
      });

      for (const occurrence of occurrences) {
        expect(toLocalDateTime(occurrence.at, anchor.timeZone).timeMs).toBe(expectedTimeMs);
      }
    },
  );
});
