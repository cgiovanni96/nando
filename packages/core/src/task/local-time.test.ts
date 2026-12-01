import { test } from "@fast-check/vitest";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  addDays,
  addMonthsClamped,
  daysBetween,
  daysInMonth,
  fromLocalDateTime,
  isoWeekday,
  toLocalDateTime,
  type LocalDateTime,
} from "./local-time";

const ROME = "Europe/Rome";
const NEW_YORK = "America/New_York";
const LORD_HOWE = "Australia/Lord_Howe";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

function local(date: string, timeMs: number): LocalDateTime {
  return { date, timeMs };
}

function at(hours: number, minutes: number, milliseconds = 0): number {
  return hours * 3_600_000 + minutes * MINUTE_MS + milliseconds;
}

function sameLocal(a: LocalDateTime, b: LocalDateTime): boolean {
  return a.date === b.date && a.timeMs === b.timeMs;
}

/** L'orologio locale letto come se fosse UTC: base per confrontare i momenti. */
function wallClockMs(value: LocalDateTime): number {
  const year = Number(value.date.slice(0, 4));
  const month = Number(value.date.slice(5, 7));
  const day = Number(value.date.slice(8, 10));
  return Date.UTC(year, month - 1, day) + value.timeMs;
}

function offsetAt(instantMs: number, timeZone: string): number {
  return wallClockMs(toLocalDateTime(new Date(instantMs), timeZone)) - instantMs;
}

/** Una piega esiste quando un istante vicino segna lo stesso orologio locale. */
function isAmbiguous(value: LocalDateTime, timeZone: string): boolean {
  const base = fromLocalDateTime(value, timeZone).getTime();
  return [30 * MINUTE_MS, 60 * MINUTE_MS, 120 * MINUTE_MS].some((delta) =>
    sameLocal(toLocalDateTime(new Date(base + delta), timeZone), value),
  );
}

const localDateArb = fc
  .date({
    min: new Date("1990-01-01T00:00:00.000Z"),
    max: new Date("2100-12-31T00:00:00.000Z"),
    noInvalidDate: true,
  })
  .map((date) => date.toISOString().slice(0, 10));

const instantArb = fc.date({
  min: new Date("1990-01-01T00:00:00.000Z"),
  max: new Date("2100-12-31T23:59:59.999Z"),
  noInvalidDate: true,
});

const localDateTimeArb = fc.record({
  date: localDateArb,
  timeMs: fc.integer({ min: 0, max: 86_399_999 }),
});

const zoneArb = fc.constantFrom("UTC", ROME, NEW_YORK, LORD_HOWE, "Asia/Kolkata");

describe("toLocalDateTime", () => {
  it("restituisce il giorno e i millisecondi dalla mezzanotte locale", () => {
    expect(toLocalDateTime(new Date("2026-03-29T01:30:00Z"), ROME)).toEqual({
      date: "2026-03-29",
      timeMs: 12_600_000,
    });
  });

  it("usa hourCycle h23: la mezzanotte è l'ora zero", () => {
    expect(toLocalDateTime(new Date("2026-07-01T00:00:00Z"), "UTC")).toEqual({
      date: "2026-07-01",
      timeMs: 0,
    });
  });

  it("conserva i millisecondi dell'istante", () => {
    const result = toLocalDateTime(new Date("2026-07-01T08:00:00.123Z"), ROME);

    expect(result).toEqual({ date: "2026-07-01", timeMs: at(10, 0, 123) });
  });
});

describe("fromLocalDateTime", () => {
  it("sposta avanti un orario inesistente nel buco di primavera (RFC 5545 §3.3.5)", () => {
    expect(fromLocalDateTime(local("2026-03-29", at(2, 30)), ROME).toISOString()).toBe(
      "2026-03-29T01:30:00.000Z",
    );
  });

  it("sceglie l'istante precedente per un orario ambiguo d'autunno", () => {
    expect(fromLocalDateTime(local("2026-10-25", at(2, 30)), ROME).toISOString()).toBe(
      "2026-10-25T00:30:00.000Z",
    );
  });

  it("applica l'offset estivo e quello invernale a Roma", () => {
    expect(fromLocalDateTime(local("2026-07-01", at(10, 0)), ROME).toISOString()).toBe(
      "2026-07-01T08:00:00.000Z",
    );
    expect(fromLocalDateTime(local("2026-01-15", at(10, 0)), ROME).toISOString()).toBe(
      "2026-01-15T09:00:00.000Z",
    );
  });

  it("applica la stessa politica a New York", () => {
    expect(fromLocalDateTime(local("2026-03-08", at(2, 30)), NEW_YORK).toISOString()).toBe(
      "2026-03-08T07:30:00.000Z",
    );
    expect(fromLocalDateTime(local("2026-11-01", at(1, 30)), NEW_YORK).toISOString()).toBe(
      "2026-11-01T05:30:00.000Z",
    );
  });

  it("conserva la parte in millisecondi", () => {
    const requested = local("2026-07-01", at(10, 0, 123));

    expect(toLocalDateTime(fromLocalDateTime(requested, ROME), ROME)).toEqual(requested);
  });
});

describe("aritmetica di calendario", () => {
  it("addDays attraversa mesi, anni e anni bisestili", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("daysBetween è to - from ed è negativo quando to < from", () => {
    expect(daysBetween("2026-01-01", "2026-01-31")).toBe(30);
    expect(daysBetween("2026-01-31", "2026-01-01")).toBe(-30);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
  });

  it("isoWeekday usa 1 = lunedì ... 7 = domenica", () => {
    expect(isoWeekday("2026-12-01")).toBe(2);
    expect(isoWeekday("2026-11-29")).toBe(7);
    expect(isoWeekday("2026-11-30")).toBe(1);
  });

  it("daysInMonth conosce gli anni bisestili gregoriani", () => {
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2100, 2)).toBe(28);
    expect(daysInMonth(2026, 12)).toBe(31);
  });
});

describe("addMonthsClamped", () => {
  it("limita il giorno alla fine del mese di arrivo", () => {
    expect(addMonthsClamped("2026-01-31", 1, 31)).toBe("2026-02-28");
    expect(addMonthsClamped("2026-01-31", 2, 31)).toBe("2026-03-31");
    expect(addMonthsClamped("2026-01-31", 3, 31)).toBe("2026-04-30");
    expect(addMonthsClamped("2028-02-29", 12, 29)).toBe("2029-02-28");
  });

  it("funziona anche con mesi negativi", () => {
    expect(addMonthsClamped("2026-03-31", -1, 31)).toBe("2026-02-28");
    expect(addMonthsClamped("2026-01-15", -1, 15)).toBe("2025-12-15");
  });
});

describe("local time (proprietà)", () => {
  test.prop([instantArb, zoneArb])(
    "il round-trip conserva l'istante, o sceglie quello precedente di una piega",
    (instant, timeZone) => {
      const localTime = toLocalDateTime(instant, timeZone);
      const back = fromLocalDateTime(localTime, timeZone);

      expect(toLocalDateTime(back, timeZone)).toEqual(localTime);
      expect(back.getTime()).toBeLessThanOrEqual(instant.getTime());
      if (back.getTime() !== instant.getTime()) {
        expect(isAmbiguous(localTime, timeZone)).toBe(true);
      }
    },
  );

  test.prop([localDateTimeArb, zoneArb])(
    "un orario nel buco avanza esattamente della lunghezza del buco",
    (localTime, timeZone) => {
      const result = fromLocalDateTime(localTime, timeZone);
      const actual = toLocalDateTime(result, timeZone);
      const requestedMs = wallClockMs(localTime);
      const actualMs = wallClockMs(actual);

      expect(actualMs).toBeGreaterThanOrEqual(requestedMs);
      if (actualMs > requestedMs) {
        const gap = actualMs - requestedMs;
        const before = offsetAt(result.getTime() - DAY_MS, timeZone);
        const after = offsetAt(result.getTime(), timeZone);

        expect(gap).toBe(after - before);
      } else {
        expect(actual).toEqual(localTime);
      }
    },
  );
});

describe("calendario (proprietà)", () => {
  test.prop([localDateArb, fc.integer({ min: -20_000, max: 20_000 })])(
    "daysBetween(d, addDays(d, n)) è n",
    (date, days) => {
      expect(daysBetween(date, addDays(date, days))).toBe(days);
    },
  );

  test.prop([localDateArb])("isoWeekday sta tra 1 e 7", (date) => {
    const weekday = isoWeekday(date);

    expect(weekday).toBeGreaterThanOrEqual(1);
    expect(weekday).toBeLessThanOrEqual(7);
  });
});
