import { describe, expect, it } from "vitest";

import {
  defaultSettings,
  isActive,
  offsetViolation,
  reminderDefaults,
  requestViolation,
  type NotificationRequestInput,
} from "./domain";
import { toNotificationOutboxRecord } from "./events";

const ID = "0199a4c2-7a10-7000-8000-000000000601";

function input(overrides: Partial<NotificationRequestInput> = {}): NotificationRequestInput {
  return {
    requestId: ID,
    recipientId: ID,
    dedupKey: "task:x:dueSoon",
    threadKey: "task:x",
    source: "tasks",
    entityRef: { type: "task_occurrence", id: ID },
    trigger: "task.dueSoon",
    triggerAt: new Date("2026-11-30T08:00:00.000Z"),
    timeZone: "Europe/Rome",
    title: "Pagare l'affitto",
    body: "",
    deepLink: "/tasks/x",
    priority: "normal",
    ...overrides,
  };
}

describe("requestViolation", () => {
  it("accetta una richiesta completa", () => {
    expect(requestViolation(input())).toBeNull();
  });

  it.each([
    ["dedupKey vuota", { dedupKey: " " }],
    ["threadKey vuota", { threadKey: "" }],
    ["titolo vuoto", { title: "  " }],
    ["triggerAt non valido", { triggerAt: new Date("x") }],
    ["deep link esterno", { deepLink: "https://example.com" }],
  ])("rifiuta %s", (_label, overrides) => {
    expect(requestViolation(input(overrides))?.code).toBe("validation_error");
  });
});

describe("offsetViolation", () => {
  it("accetta 0 e una settimana", () => {
    expect(offsetViolation({ allDayOffsetMinutes: 0, timedOffsetMinutes: 10080 })).toBeNull();
  });

  it.each([
    { allDayOffsetMinutes: -1, timedOffsetMinutes: 30 },
    { allDayOffsetMinutes: 1440, timedOffsetMinutes: 10081 },
    { allDayOffsetMinutes: 1.5, timedOffsetMinutes: 30 },
  ])("rifiuta %o", (update) => {
    expect(offsetViolation(update)?.code).toBe("validation_error");
  });
});

describe("default e attive", () => {
  it("i default sono 1440 minuti dalle 08:00 per l'all-day e 30 per il timed", () => {
    expect(reminderDefaults(defaultSettings(ID, "Europe/Rome"))).toEqual({
      allDayOffsetMinutes: 1440,
      allDayReferenceTime: "08:00",
      timedOffsetMinutes: 30,
    });
  });

  it("una notifica dismessa o risolta non è attiva", () => {
    const at = new Date();
    expect(isActive({ dismissedAt: null, resolvedAt: null })).toBe(true);
    expect(isActive({ dismissedAt: at, resolvedAt: null })).toBe(false);
    expect(isActive({ dismissedAt: null, resolvedAt: at })).toBe(false);
  });
});

describe("toNotificationOutboxRecord", () => {
  it("porta gli offset nel payload, con l'istante in ISO", () => {
    const occurredAt = new Date("2026-11-30T08:00:00.000Z");
    const record = toNotificationOutboxRecord({
      type: "NotificationSettingsChanged",
      userId: ID,
      allDayOffsetMinutes: 720,
      allDayReferenceTime: "08:00",
      timedOffsetMinutes: 15,
      version: 2,
      occurredAt,
    });

    expect(record).toEqual({
      type: "NotificationSettingsChanged",
      aggregateType: "notification_settings",
      aggregateId: ID,
      occurredAt,
      payload: {
        userId: ID,
        allDayOffsetMinutes: 720,
        allDayReferenceTime: "08:00",
        timedOffsetMinutes: 15,
        version: 2,
        occurredAt: "2026-11-30T08:00:00.000Z",
      },
    });
  });
});
