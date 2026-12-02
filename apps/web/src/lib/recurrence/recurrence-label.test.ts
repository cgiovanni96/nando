import { describe, expect, it } from "vitest";

import { i18n } from "@web/lib/i18n";
import { formatRecurrenceLabel } from "./recurrence-label";

const t = i18n.t.bind(i18n);

describe("formatRecurrenceLabel", () => {
  it("joins frequency, weekdays and end in reading order", () => {
    expect(
      formatRecurrenceLabel(t, [
        { key: "task.recurrence.frequency.weekly", params: { count: 2 } },
        { key: "task.recurrence.weekday.mo", params: {} },
        { key: "task.recurrence.weekday.we", params: {} },
        { key: "task.recurrence.end.untilDate", params: { date: "2027-01-31" } },
      ]),
    ).toBe("Ogni 2 settimane · lun, mer · fino al 31 gen 2027");
  });

  it("uses the singular for an interval of one and a count", () => {
    expect(
      formatRecurrenceLabel(t, [
        { key: "task.recurrence.frequency.daily", params: { count: 1 } },
        { key: "task.recurrence.end.count", params: { count: 5 } },
      ]),
    ).toBe("Ogni giorno · 5 volte");
  });

  it("says «Non si ripete» without a rule and drops unknown keys", () => {
    expect(formatRecurrenceLabel(t, null)).toBe("Non si ripete");
    expect(
      formatRecurrenceLabel(t, [
        { key: "task.recurrence.frequency.monthly", params: { count: 1 } },
        { key: "task.recurrence.unknown.part", params: {} },
      ]),
    ).toBe("Ogni mese");
  });
});
