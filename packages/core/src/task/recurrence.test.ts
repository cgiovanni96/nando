import { test } from "@fast-check/vitest";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { ok } from "@nando/kernel";

import {
  parseRecurrenceRule,
  recurrenceLabel,
  serializeRecurrenceRule,
  WEEKDAYS,
  type RecurrenceEnd,
  type RecurrenceFrequency,
  type RecurrenceRule,
  type Weekday,
} from "./recurrence";

function expectInvalid(text: string): void {
  const result = parseRecurrenceRule(text);

  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe("validation_error");
}

describe("parseRecurrenceRule", () => {
  it("accetta prefisso facoltativo, maiuscole/minuscole e spazi", () => {
    expect(parseRecurrenceRule("  rrule:freq=weekly;byday=th,mo;interval=3  ")).toEqual(
      ok({ freq: "weekly", interval: 3, byWeekday: ["MO", "TH"], end: null }),
    );
  });

  it("accetta tutte le frequenze del sottoinsieme", () => {
    for (const [text, freq] of [
      ["FREQ=DAILY", "daily"],
      ["FREQ=WEEKLY", "weekly"],
      ["FREQ=MONTHLY", "monthly"],
      ["FREQ=YEARLY", "yearly"],
    ] as const) {
      expect(parseRecurrenceRule(text)).toEqual(
        ok({ freq, interval: 1, byWeekday: [], end: null }),
      );
    }
  });

  it("applica INTERVAL di default a 1 e ordina BYDAY da lunedì a domenica", () => {
    expect(parseRecurrenceRule("BYDAY=SU,MO;FREQ=weekly")).toEqual(
      ok({ freq: "weekly", interval: 1, byWeekday: ["MO", "SU"], end: null }),
    );
  });

  it("richiede FREQ", () => {
    expectInvalid("");
    expectInvalid("RRULE:");
    expectInvalid("INTERVAL=2");
    expectInvalid("BYDAY=MO");
  });

  it("rifiuta una FREQ sconosciuta", () => {
    expectInvalid("FREQ=HOURLY");
    expectInvalid("FREQ=SECONDLY");
  });

  it("rifiuta le chiavi fuori dal sottoinsieme", () => {
    expectInvalid("FREQ=DAILY;WKST=MO");
    expectInvalid("FREQ=DAILY;BYMONTHDAY=1");
    expectInvalid("FREQ=DAILY;BYSETPOS=1");
    expectInvalid("FREQ=DAILY;BYHOUR=10");
  });

  it("rifiuta una chiave duplicata", () => {
    expectInvalid("FREQ=DAILY;FREQ=WEEKLY");
    expectInvalid("FREQ=DAILY;INTERVAL=2;INTERVAL=3");
  });

  it("rifiuta un valore vuoto", () => {
    expectInvalid("FREQ=");
    expectInvalid("FREQ=DAILY;INTERVAL=");
    expectInvalid("FREQ=DAILY;UNTIL=");
  });

  it("rifiuta INTERVAL e COUNT fuori da 1..1000", () => {
    expectInvalid("FREQ=DAILY;INTERVAL=0");
    expectInvalid("FREQ=DAILY;INTERVAL=1.5");
    expectInvalid("FREQ=DAILY;INTERVAL=1001");
    expectInvalid("FREQ=DAILY;COUNT=0");
    expectInvalid("FREQ=DAILY;COUNT=-1");
    expectInvalid("FREQ=DAILY;COUNT=1001");
  });

  it("rifiuta BYDAY con un ordinale", () => {
    expectInvalid("FREQ=WEEKLY;BYDAY=1MO");
    expectInvalid("FREQ=WEEKLY;BYDAY=-1FR");
  });

  it("rifiuta BYDAY con codici sconosciuti o duplicati", () => {
    expectInvalid("FREQ=WEEKLY;BYDAY=XX");
    expectInvalid("FREQ=WEEKLY;BYDAY=MO,MO");
  });

  it("rifiuta BYDAY con una frequenza diversa da WEEKLY", () => {
    expectInvalid("FREQ=DAILY;BYDAY=MO");
    expectInvalid("FREQ=MONTHLY;BYDAY=MO");
    expectInvalid("FREQ=YEARLY;BYDAY=MO");
  });

  it("rifiuta COUNT e UNTIL insieme", () => {
    expectInvalid("FREQ=DAILY;COUNT=2;UNTIL=20261231");
  });

  it("accetta UNTIL come data di calendario reale", () => {
    expect(parseRecurrenceRule("FREQ=DAILY;UNTIL=20261231")).toEqual(
      ok({
        freq: "daily",
        interval: 1,
        byWeekday: [],
        end: { kind: "untilDate", until: "2026-12-31" },
      }),
    );
  });

  it("accetta UNTIL come istante UTC reale", () => {
    expect(parseRecurrenceRule("FREQ=DAILY;UNTIL=20261231T100000Z")).toEqual(
      ok({
        freq: "daily",
        interval: 1,
        byWeekday: [],
        end: { kind: "untilInstant", until: new Date("2026-12-31T10:00:00.000Z") },
      }),
    );
  });

  it("rifiuta UNTIL non valido, floating o con data inesistente", () => {
    expectInvalid("FREQ=DAILY;UNTIL=2026-12-31");
    expectInvalid("FREQ=DAILY;UNTIL=20261231T100000");
    expectInvalid("FREQ=DAILY;UNTIL=20261331");
    expectInvalid("FREQ=DAILY;UNTIL=20260230");
    expectInvalid("FREQ=DAILY;UNTIL=20261231T250000Z");
  });
});

describe("serializeRecurrenceRule", () => {
  it("produce l'ordine canonico con INTERVAL, BYDAY e COUNT", () => {
    expect(
      serializeRecurrenceRule({
        freq: "weekly",
        interval: 2,
        byWeekday: ["TH", "MO"],
        end: { kind: "count", count: 10 },
      }),
    ).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=10");
  });

  it("omette INTERVAL=1 e BYDAY vuoto", () => {
    expect(serializeRecurrenceRule({ freq: "daily", interval: 1, byWeekday: [], end: null })).toBe(
      "FREQ=DAILY",
    );
  });

  it("scrive UNTIL come data compatta o istante UTC", () => {
    expect(
      serializeRecurrenceRule({
        freq: "monthly",
        interval: 1,
        byWeekday: [],
        end: { kind: "untilDate", until: "2026-12-31" },
      }),
    ).toBe("FREQ=MONTHLY;UNTIL=20261231");

    expect(
      serializeRecurrenceRule({
        freq: "yearly",
        interval: 1,
        byWeekday: [],
        end: { kind: "untilInstant", until: new Date("2026-12-31T10:00:00.000Z") },
      }),
    ).toBe("FREQ=YEARLY;UNTIL=20261231T100000Z");
  });
});

describe("recurrenceLabel", () => {
  it("produce frequenza, giorni e fine nell'ordine previsto", () => {
    const rule: RecurrenceRule = {
      freq: "weekly",
      interval: 2,
      byWeekday: ["MO", "TH"],
      end: { kind: "count", count: 10 },
    };

    expect(recurrenceLabel(rule)).toEqual([
      { key: "task.recurrence.frequency.weekly", params: { count: 2 } },
      { key: "task.recurrence.weekday.mo", params: {} },
      { key: "task.recurrence.weekday.th", params: {} },
      { key: "task.recurrence.end.count", params: { count: 10 } },
    ]);
  });

  it("usa la data per untilDate e l'ISO per untilInstant", () => {
    expect(
      recurrenceLabel({
        freq: "monthly",
        interval: 1,
        byWeekday: [],
        end: { kind: "untilDate", until: "2026-12-31" },
      }),
    ).toEqual([
      { key: "task.recurrence.frequency.monthly", params: { count: 1 } },
      { key: "task.recurrence.end.untilDate", params: { date: "2026-12-31" } },
    ]);

    expect(
      recurrenceLabel({
        freq: "daily",
        interval: 3,
        byWeekday: [],
        end: { kind: "untilInstant", until: new Date("2026-12-31T10:00:00.000Z") },
      }),
    ).toEqual([
      { key: "task.recurrence.frequency.daily", params: { count: 3 } },
      {
        key: "task.recurrence.end.untilInstant",
        params: { instant: "2026-12-31T10:00:00.000Z" },
      },
    ]);
  });
});

const MIN_DATE = new Date("1970-01-01T00:00:00.000Z");
const MAX_DATE = new Date("2100-12-31T23:59:59.999Z");

const frequency = fc.constantFrom<RecurrenceFrequency>("daily", "weekly", "monthly", "yearly");

const untilDate: fc.Arbitrary<string> = fc
  .date({ min: MIN_DATE, max: MAX_DATE, noInvalidDate: true })
  .map((date) => date.toISOString().slice(0, 10));

const untilInstant: fc.Arbitrary<Date> = fc
  .date({ min: MIN_DATE, max: MAX_DATE, noInvalidDate: true })
  .map((date) => new Date(Math.floor(date.getTime() / 1000) * 1000));

const countEnd: fc.Arbitrary<RecurrenceEnd> = fc.record({
  kind: fc.constant("count" as const),
  count: fc.integer({ min: 1, max: 1000 }),
});

const dateEnd: fc.Arbitrary<RecurrenceEnd> = fc.record({
  kind: fc.constant("untilDate" as const),
  until: untilDate,
});

const instantEnd: fc.Arbitrary<RecurrenceEnd> = fc.record({
  kind: fc.constant("untilInstant" as const),
  until: untilInstant,
});

const end: fc.Arbitrary<RecurrenceEnd | null> = fc.oneof(
  fc.constant(null),
  countEnd,
  dateEnd,
  instantEnd,
);

const weeklyDays: fc.Arbitrary<Weekday[]> = fc.subarray([...WEEKDAYS]);

const rule: fc.Arbitrary<RecurrenceRule> = fc
  .record({
    freq: frequency,
    interval: fc.integer({ min: 1, max: 1000 }),
    end,
  })
  .chain((base) => {
    const days = base.freq === "weekly" ? weeklyDays : fc.constant<Weekday[]>([]);

    return days.map((selected) => {
      const byWeekday = selected.toSorted((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b));

      return { freq: base.freq, interval: base.interval, byWeekday, end: base.end };
    });
  });

const FORBIDDEN_PARTS = [
  "WKST=MO",
  "BYMONTHDAY=1",
  "BYSETPOS=1",
  "BYHOUR=10",
  "BYMINUTE=30",
  "BYSECOND=30",
  "BYMONTH=1",
  "BYYEARDAY=1",
];

describe("recurrence rule (properties)", () => {
  test.prop([rule])("parse e serialize fanno il round-trip di ogni regola valida", (input) => {
    expect(parseRecurrenceRule(serializeRecurrenceRule(input))).toEqual(ok(input));
  });

  test.prop([rule, fc.constantFrom(...FORBIDDEN_PARTS)])(
    "una regola valida con una chiave vietata in coda è rifiutata",
    (input, forbidden) => {
      const result = parseRecurrenceRule(`${serializeRecurrenceRule(input)};${forbidden}`);

      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("validation_error");
    },
  );
});
