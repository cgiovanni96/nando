import { describe, expect, it } from "vitest";

import type { ReminderDefaults } from "../notification/domain";
import {
  occurrenceTriggers,
  overdueAt,
  triggerDedupKey,
  triggerRequestId,
  triggerText,
  type ReminderSetting,
} from "./reminders";
import type { Schedule } from "./schedule";

const ROME = "Europe/Rome";
const DEFAULTS: ReminderDefaults = {
  allDayOffsetMinutes: 1440,
  allDayReferenceTime: "08:00",
  timedOffsetMinutes: 30,
};
const DEFAULT: ReminderSetting = { mode: "default", offsetMinutes: null };

/** Lunedì 30 novembre 2026, 09:00 a Roma. */
const NOW = new Date("2026-11-30T08:00:00.000Z");

function timed(to: string, from: string | null = null): Schedule {
  return {
    allDay: false,
    from: from === null ? null : new Date(from),
    to: new Date(to),
    timeZone: ROME,
  };
}

function allDay(to: string, from: string | null = null): Schedule {
  return { allDay: true, from, to, timeZone: ROME };
}

function at(triggers: ReturnType<typeof occurrenceTriggers>, kind: string): string | undefined {
  return triggers.find((trigger) => trigger.kind === kind)?.triggerAt.toISOString();
}

describe("occurrenceTriggers", () => {
  it("un punto con orario: dueSoon mezz'ora prima e overdue alla scadenza", () => {
    const triggers = occurrenceTriggers({
      schedule: timed("2026-12-01T17:00:00.000Z"),
      reminder: DEFAULT,
      defaults: DEFAULTS,
      now: NOW,
    });

    expect(triggers.map((trigger) => [trigger.trigger, trigger.priority])).toEqual([
      ["task.dueSoon", "normal"],
      ["task.overdue", "high"],
    ]);
    expect(at(triggers, "dueSoon")).toBe("2026-12-01T16:30:00.000Z");
    expect(at(triggers, "overdue")).toBe("2026-12-01T17:00:00.000Z");
  });

  it("un all-day: il giorno prima alle 08:00 locali, overdue alla fine del giorno", () => {
    const triggers = occurrenceTriggers({
      schedule: allDay("2026-12-03"),
      reminder: DEFAULT,
      defaults: DEFAULTS,
      now: NOW,
    });

    expect(at(triggers, "dueSoon")).toBe("2026-12-02T07:00:00.000Z");
    expect(at(triggers, "overdue")).toBe("2026-12-03T23:00:00.000Z");
  });

  it("un intervallo: starts prima dell'inizio, con priorità bassa, e niente dueSoon", () => {
    const triggers = occurrenceTriggers({
      schedule: timed("2026-12-01T12:00:00.000Z", "2026-12-01T10:00:00.000Z"),
      reminder: DEFAULT,
      defaults: DEFAULTS,
      now: NOW,
    });

    expect(triggers.map((trigger) => trigger.kind)).toEqual(["starts", "overdue"]);
    expect(at(triggers, "starts")).toBe("2026-12-01T09:30:00.000Z");
    expect(triggers[0]?.priority).toBe("low");
  });

  it("un offset personalizzato 0 scatta al momento", () => {
    const triggers = occurrenceTriggers({
      schedule: timed("2026-12-01T17:00:00.000Z"),
      reminder: { mode: "custom", offsetMinutes: 0 },
      defaults: DEFAULTS,
      now: NOW,
    });

    expect(at(triggers, "dueSoon")).toBe("2026-12-01T17:00:00.000Z");
  });

  it("con none resta solo l'overdue", () => {
    const triggers = occurrenceTriggers({
      schedule: timed("2026-12-01T17:00:00.000Z"),
      reminder: { mode: "none", offsetMinutes: null },
      defaults: DEFAULTS,
      now: NOW,
    });

    expect(triggers.map((trigger) => trigger.kind)).toEqual(["overdue"]);
  });

  it("un promemoria già passato resta e scatta al primo giro", () => {
    const triggers = occurrenceTriggers({
      schedule: timed("2026-11-30T08:10:00.000Z"),
      reminder: DEFAULT,
      defaults: DEFAULTS,
      now: NOW,
    });

    expect(at(triggers, "dueSoon")).toBe("2026-11-30T07:40:00.000Z");
  });

  it("un'occorrenza già in ritardo programma solo l'overdue", () => {
    const triggers = occurrenceTriggers({
      schedule: timed("2026-11-30T07:00:00.000Z"),
      reminder: DEFAULT,
      defaults: DEFAULTS,
      now: NOW,
    });

    expect(triggers.map((trigger) => trigger.kind)).toEqual(["overdue"]);
  });

  it("l'overdue di un all-day cade a mezzanotte anche al cambio d'ora", () => {
    expect(overdueAt(allDay("2026-03-28")).toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(overdueAt(allDay("2026-03-29")).toISOString()).toBe("2026-03-29T22:00:00.000Z");
  });
});

describe("chiavi e testo", () => {
  it("il requestId è un UUID stabile per evento e notifica logica", () => {
    const dedupKey = triggerDedupKey("occ", "dueSoon");
    const first = triggerRequestId("event", dedupKey);

    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(triggerRequestId("event", dedupKey)).toBe(first);
    expect(triggerRequestId("event", triggerDedupKey("occ", "overdue"))).not.toBe(first);
    expect(triggerRequestId("other", dedupKey)).not.toBe(first);
  });

  it("scrive il momento in italiano, con date assolute", () => {
    expect(
      triggerText({
        kind: "dueSoon",
        schedule: timed("2026-12-01T17:00:00.000Z"),
        title: "Affitto",
      }),
    ).toEqual({ title: "Affitto", body: "Scade martedì 1 dicembre alle 18:00." });
    expect(
      triggerText({ kind: "overdue", schedule: allDay("2026-12-03"), title: "Affitto" }).body,
    ).toBe("Scadenza passata: giovedì 3 dicembre.");
  });
});
