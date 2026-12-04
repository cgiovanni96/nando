import { test } from "@fast-check/vitest";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { ReminderDefaults } from "../notification/domain";
import { addDays, toLocalDateTime } from "./local-time";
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

  it("il promemoria di un all-day resta alle 08:00 locali del giorno prima al cambio d'ora", () => {
    const now = new Date("2026-03-01T08:00:00.000Z");
    const march = occurrenceTriggers({
      schedule: allDay("2026-03-29"),
      reminder: DEFAULT,
      defaults: DEFAULTS,
      now,
    });
    const october = occurrenceTriggers({
      schedule: allDay("2026-10-25"),
      reminder: DEFAULT,
      defaults: DEFAULTS,
      now,
    });

    // Sabato 28 marzo è ancora CET (+01:00), sabato 24 ottobre è CEST (+02:00).
    expect(at(march, "dueSoon")).toBe("2026-03-28T07:00:00.000Z");
    expect(at(october, "dueSoon")).toBe("2026-10-24T06:00:00.000Z");
  });

  it("un offset personalizzato di un all-day si conta in ore locali attraverso il cambio d'ora", () => {
    const triggers = occurrenceTriggers({
      schedule: allDay("2026-03-30"),
      reminder: { mode: "custom", offsetMinutes: 2 * 1440 + 60 },
      defaults: DEFAULTS,
      now: new Date("2026-03-01T08:00:00.000Z"),
    });

    // Due giorni e un'ora prima delle 08:00 di lunedì: sabato 28 alle 07:00 CET.
    expect(at(triggers, "dueSoon")).toBe("2026-03-28T06:00:00.000Z");
  });

  it("il promemoria di un timed si conta in minuti reali anche al cambio d'ora", () => {
    const triggers = occurrenceTriggers({
      schedule: timed("2026-03-29T01:30:00.000Z"),
      reminder: { mode: "custom", offsetMinutes: 120 },
      defaults: DEFAULTS,
      now: new Date("2026-03-01T08:00:00.000Z"),
    });

    // Le 03:30 CEST meno due ore reali sono le 00:30 CET: il buco delle 02:00 non conta.
    expect(at(triggers, "dueSoon")).toBe("2026-03-28T23:30:00.000Z");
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

const localDateArb = fc
  .date({
    min: new Date("2000-01-01T00:00:00.000Z"),
    max: new Date("2100-12-31T00:00:00.000Z"),
    noInvalidDate: true,
  })
  .map((date) => date.toISOString().slice(0, 10));

// Zone con il cambio d'ora di notte, lontano dalle 08:00, e una senza.
const zoneArb = fc.constantFrom(
  ROME,
  "America/New_York",
  "Australia/Sydney",
  "Australia/Lord_Howe",
  "Asia/Kolkata",
);

describe("occurrenceTriggers (proprietà)", () => {
  test.prop([localDateArb, zoneArb])(
    "il promemoria di default di un all-day è il giorno prima alle 08:00 locali",
    (date, timeZone) => {
      const triggers = occurrenceTriggers({
        schedule: { allDay: true, from: null, to: date, timeZone },
        reminder: DEFAULT,
        defaults: DEFAULTS,
        now: new Date("1999-01-01T00:00:00.000Z"),
      });
      const dueSoon = triggers.find((trigger) => trigger.kind === "dueSoon");

      expect(dueSoon && toLocalDateTime(dueSoon.triggerAt, timeZone)).toEqual({
        date: addDays(date, -1),
        timeMs: 8 * 60 * 60 * 1000,
      });
    },
  );
});
