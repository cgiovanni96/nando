import { describe, expect, it } from "vitest";

import { formatRelativeTime } from "./relative-time";

const NOW = new Date("2026-12-03T10:00:00.000Z");

describe("formatRelativeTime", () => {
  it("says how long ago, in the largest unit that fits", () => {
    expect(formatRelativeTime("2026-12-03T09:59:30.000Z", NOW)).toBe("ora");
    expect(formatRelativeTime("2026-12-03T09:55:00.000Z", NOW)).toBe("5 minuti fa");
    expect(formatRelativeTime("2026-12-03T07:00:00.000Z", NOW)).toBe("3 ore fa");
    expect(formatRelativeTime("2026-12-02T09:00:00.000Z", NOW)).toBe("ieri");
  });

  it("falls back to the date after a week", () => {
    expect(formatRelativeTime("2026-11-20T09:00:00.000Z", NOW)).toBe("20 nov");
  });

  it("treats a timestamp ahead of the clock as now", () => {
    expect(formatRelativeTime("2026-12-03T10:00:20.000Z", NOW)).toBe("ora");
  });
});
