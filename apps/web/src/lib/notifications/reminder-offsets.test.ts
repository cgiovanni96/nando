import { describe, expect, it } from "vitest";

import { i18n } from "@web/lib/i18n";
import { formatReminderOffset, offsetChoices } from "./reminder-offsets";

const t = i18n.t.bind(i18n);

describe("formatReminderOffset", () => {
  it("counts all-day offsets back from the reference time", () => {
    expect(formatReminderOffset(t, true, 0)).toBe("Il giorno stesso alle 08:00");
    expect(formatReminderOffset(t, true, 1440)).toBe("Il giorno prima alle 08:00");
    expect(formatReminderOffset(t, true, 2880)).toBe("2 giorni prima alle 08:00");
    expect(formatReminderOffset(t, true, 10_080)).toBe("Una settimana prima alle 08:00");
  });

  it("moves the clock when an all-day offset is not a whole day", () => {
    expect(formatReminderOffset(t, true, 720)).toBe("Il giorno prima alle 20:00");
    expect(formatReminderOffset(t, true, 60)).toBe("Il giorno stesso alle 07:00");
    expect(formatReminderOffset(t, true, 0, "09:30")).toBe("Il giorno stesso alle 09:30");
  });

  it("names timed offsets in the largest unit that divides them", () => {
    expect(formatReminderOffset(t, false, 0)).toBe("All'ora esatta");
    expect(formatReminderOffset(t, false, 1)).toBe("1 minuto prima");
    expect(formatReminderOffset(t, false, 30)).toBe("30 minuti prima");
    expect(formatReminderOffset(t, false, 60)).toBe("1 ora prima");
    expect(formatReminderOffset(t, false, 120)).toBe("2 ore prima");
    expect(formatReminderOffset(t, false, 90)).toBe("90 minuti prima");
    expect(formatReminderOffset(t, false, 1440)).toBe("Il giorno prima");
    expect(formatReminderOffset(t, false, 2880)).toBe("2 giorni prima");
  });
});

describe("offsetChoices", () => {
  it("offers the list for the schedule kind", () => {
    expect(offsetChoices(true, 1440)).toEqual([0, 1440, 2880, 10_080]);
    expect(offsetChoices(false, null)).toEqual([0, 5, 10, 15, 30, 60, 120, 1440]);
  });

  it("keeps a saved value the list does not have, in order", () => {
    expect(offsetChoices(true, 720)).toEqual([0, 720, 1440, 2880, 10_080]);
  });
});
