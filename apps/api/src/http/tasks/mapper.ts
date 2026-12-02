// Mapping dominio -> DTO del gruppo Task: nessun `Date` attraversa il wire.

import { restorableUntil, type Schedule, type Task, type TaskHistoryEntry } from "@nando/core";

import type { ScheduleDto, TaskDto } from "./contract/shared";
import type { TaskHistoryEntryDto } from "./operations/task-history/contract";

/** Date locali restano `YYYY-MM-DD`; gli istanti diventano ISO 8601 UTC. */
export function toScheduleDto(schedule: Schedule): ScheduleDto {
  return schedule.allDay
    ? { allDay: true, from: schedule.from, to: schedule.to, timeZone: schedule.timeZone }
    : {
        allDay: false,
        from: schedule.from?.toISOString() ?? null,
        to: schedule.to.toISOString(),
        timeZone: schedule.timeZone,
      };
}

export function toTaskDto(task: Task): TaskDto {
  return {
    id: task.id,
    occurrenceId: task.occurrenceId,
    seriesId: task.seriesId,
    recurrenceRule: task.recurrenceRule,
    endedAt: task.endedAt?.toISOString() ?? null,
    title: task.title,
    status: task.status,
    schedule: task.schedule ? toScheduleDto(task.schedule) : null,
    timeZone: task.timeZone,
    spaceId: task.spaceId,
    reminderMode: task.reminderMode,
    reminderOffsetMinutes: task.reminderOffsetMinutes,
    version: task.version,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    deletedAt: task.deletedAt?.toISOString() ?? null,
    restorableUntil: task.deletedAt ? restorableUntil(task.deletedAt).toISOString() : null,
  };
}

export function toTaskHistoryDto(entry: TaskHistoryEntry): TaskHistoryEntryDto {
  return { kind: entry.kind, at: entry.at.toISOString() };
}
