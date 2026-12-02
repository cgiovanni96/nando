import { describe, expect, it } from "vitest";

import {
  toTaskOutboxRecord,
  type TaskOccurrenceRescheduled,
  type TaskOccurrenceScheduled,
  type TaskOutboxRecord,
} from "./events";

const TASK_ID = "3d0a0d4e-5e5d-4a1a-8a54-6f9f0a1b2c3d";
const SERIES_ID = "6f0b1c2d-3e4f-4a5b-8c9d-0e1f2a3b4c5d";
const OCCURRENCE_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

const TIMED: TaskOccurrenceScheduled = {
  type: "TaskOccurrenceScheduled",
  taskId: TASK_ID,
  seriesId: SERIES_ID,
  occurrenceId: OCCURRENCE_ID,
  occurredAt: new Date("2026-03-16T09:00:00.000Z"),
  schedule: {
    allDay: false,
    from: new Date("2026-03-16T09:00:00.000Z"),
    to: new Date("2026-03-16T10:00:00.000Z"),
    timeZone: "Europe/Rome",
  },
};

const ALL_DAY: TaskOccurrenceScheduled = {
  type: "TaskOccurrenceScheduled",
  taskId: TASK_ID,
  seriesId: SERIES_ID,
  occurrenceId: OCCURRENCE_ID,
  occurredAt: new Date("2026-03-16T09:00:00.000Z"),
  schedule: {
    allDay: true,
    from: "2026-03-16",
    to: "2026-03-18",
    timeZone: "Europe/Rome",
  },
};

describe("toTaskOutboxRecord", () => {
  it("un evento timed diventa un record con gli istanti in ISO, schedule compreso", () => {
    expect(toTaskOutboxRecord(TIMED)).toEqual({
      type: "TaskOccurrenceScheduled",
      aggregateType: "task",
      aggregateId: TASK_ID,
      occurredAt: new Date("2026-03-16T09:00:00.000Z"),
      payload: {
        taskId: TASK_ID,
        seriesId: SERIES_ID,
        occurrenceId: OCCURRENCE_ID,
        occurredAt: "2026-03-16T09:00:00.000Z",
        schedule: {
          allDay: false,
          from: "2026-03-16T09:00:00.000Z",
          to: "2026-03-16T10:00:00.000Z",
          timeZone: "Europe/Rome",
        },
      },
    });
  });

  it("un evento all-day lascia le date locali come AAAA-MM-GG", () => {
    expect(toTaskOutboxRecord(ALL_DAY)).toEqual({
      type: "TaskOccurrenceScheduled",
      aggregateType: "task",
      aggregateId: TASK_ID,
      occurredAt: new Date("2026-03-16T09:00:00.000Z"),
      payload: {
        taskId: TASK_ID,
        seriesId: SERIES_ID,
        occurrenceId: OCCURRENCE_ID,
        occurredAt: "2026-03-16T09:00:00.000Z",
        schedule: {
          allDay: true,
          from: "2026-03-16",
          to: "2026-03-18",
          timeZone: "Europe/Rome",
        },
      },
    });
  });

  it("il payload non cambia passando per JSON", () => {
    const records: TaskOutboxRecord[] = [
      toTaskOutboxRecord(TIMED),
      toTaskOutboxRecord(ALL_DAY),
      toTaskOutboxRecord({
        type: "TaskOccurrenceRescheduled",
        taskId: TASK_ID,
        seriesId: SERIES_ID,
        occurrenceId: OCCURRENCE_ID,
        occurredAt: new Date("2026-03-16T09:00:00.000Z"),
        schedule: null,
      } satisfies TaskOccurrenceRescheduled),
    ];

    for (const record of records) {
      expect(JSON.parse(JSON.stringify(record.payload))).toEqual(record.payload);
    }
  });
});
