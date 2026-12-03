import { describe, expect, it } from "vitest";

import {
  draftFromRecurrence,
  draftLabelParts,
  draftViolation,
  fallsOnMonthEnd,
  serializeRecurrence,
  type Recurrence,
  type RecurrenceDraft,
} from "./recurrence-draft";

const weekly: Recurrence = {
  freq: "weekly",
  interval: 2,
  byWeekday: ["MO", "FR"],
  end: { kind: "untilDate", until: "2027-01-31" },
  label: [],
};

function draft(overrides: Partial<RecurrenceDraft> = {}): RecurrenceDraft {
  return {
    freq: "weekly",
    interval: 1,
    byWeekday: ["WE"],
    end: "never",
    count: 10,
    until: null,
    ...overrides,
  };
}

describe("draftFromRecurrence", () => {
  it("reads a saved rule into the editor fields", () => {
    expect(draftFromRecurrence(weekly, "2026-12-07")).toEqual({
      freq: "weekly",
      interval: 2,
      byWeekday: ["MO", "FR"],
      end: "until",
      count: 10,
      until: "2027-01-31",
    });
  });

  it("starts a new rule on the weekday of the schedule", () => {
    // 2 dicembre 2026 è un mercoledì.
    expect(draftFromRecurrence(null, "2026-12-02")).toMatchObject({
      freq: "none",
      byWeekday: ["WE"],
    });
  });
});

describe("serializeRecurrence", () => {
  it("writes the canonical subset with days from Monday", () => {
    expect(serializeRecurrence(draft({ interval: 2, byWeekday: ["FR", "MO"] }))).toBe(
      "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR",
    );
  });

  it("writes the end as COUNT or UNTIL and nothing for «Non si ripete»", () => {
    expect(serializeRecurrence(draft({ freq: "daily", end: "count", count: 5 }))).toBe(
      "FREQ=DAILY;COUNT=5",
    );
    expect(serializeRecurrence(draft({ freq: "monthly", end: "until", until: "2027-06-30" }))).toBe(
      "FREQ=MONTHLY;UNTIL=20270630",
    );
    expect(serializeRecurrence(draft({ freq: "none" }))).toBeNull();
  });
});

describe("draft checks", () => {
  it("warns about the month end from the 29th on monthly and yearly rules", () => {
    expect(fallsOnMonthEnd(draft({ freq: "monthly" }), "2026-01-31")).toBe(true);
    expect(fallsOnMonthEnd(draft({ freq: "yearly" }), "2028-02-29")).toBe(true);
    expect(fallsOnMonthEnd(draft({ freq: "monthly" }), "2026-01-28")).toBe(false);
    expect(fallsOnMonthEnd(draft({ freq: "weekly" }), "2026-01-31")).toBe(false);
  });

  it("needs a schedule, a weekday and an end date where they apply", () => {
    expect(draftViolation(draft(), false)).toBe("needsSchedule");
    expect(draftViolation(draft({ byWeekday: [] }), true)).toBe("noWeekday");
    expect(draftViolation(draft({ end: "until" }), true)).toBe("noUntil");
    expect(draftViolation(draft({ freq: "none" }), false)).toBeNull();
  });

  it("labels a pending draft with the server's i18n keys", () => {
    expect(draftLabelParts(draft({ byWeekday: ["WE", "MO"], end: "count", count: 3 }))).toEqual([
      { key: "task.recurrence.frequency.weekly", params: { count: 1 } },
      { key: "task.recurrence.weekday.mo", params: {} },
      { key: "task.recurrence.weekday.we", params: {} },
      { key: "task.recurrence.end.count", params: { count: 3 } },
    ]);
  });
});
