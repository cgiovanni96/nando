export { person } from "./db/schema/person";
export {
  canContain,
  mutationViolation,
  nameViolation,
  normalizeSpaceName,
  parentViolation,
  spaceStatus,
  SPACE_KINDS,
  SPACE_NAME_MAX_LENGTH,
  type InboxCursor,
  type InboxItem,
  type Space,
  type SpaceKind,
  type SpaceStatus,
} from "./space/domain";
export { createSpaceModule, type SpaceModule, type SpaceModuleDeps } from "./space/module";
export type { InboxSource, InboxSourceQuery, SpaceDatabase } from "./space/ports";
export { space, spaceKind, type SpaceRow } from "./space/schema";
export {
  BOARD_DONE_DAYS,
  BOARD_HORIZONS,
  BOARD_STATUSES,
  isTerminalStatus,
  normalizeTaskTitle,
  reopenViolation,
  restorableUntil,
  restoreViolation,
  spaceViolation,
  TASK_DELETION_GRACE_DAYS,
  TASK_STATUS_TARGETS,
  TASK_STATUSES,
  TASK_TITLE_MAX_LENGTH,
  titleViolation,
  transitionViolation,
  type AgendaEntry,
  type BoardEntry,
  type BoardHorizon,
  type BoardStatus,
  type Task,
  type TaskHistoryEntry,
  type TaskSpaceSnapshot,
  type TaskStatus,
  type TaskStatusCommand,
} from "./task/domain";
export {
  buildSchedule,
  isValidTimeZone,
  localDate,
  scheduleDueDate,
  scheduleStartDate,
  temporalState,
  type LocalDate,
  type Schedule,
  type ScheduleInput,
  type TemporalState,
} from "./task/schedule";
export { generateOccurrences, type GeneratedOccurrence } from "./task/recurrence-generator";
export {
  parseRecurrenceRule,
  recurrenceLabel,
  serializeRecurrenceRule,
  WEEKDAYS,
  type RecurrenceEnd,
  type RecurrenceFrequency,
  type RecurrenceLabelPart,
  type RecurrenceRule,
  type Weekday,
} from "./task/recurrence";
export {
  toTaskOutboxRecord,
  type TaskCompleted,
  type TaskCompletionReverted,
  type TaskEvent,
  type TaskOccurrenceClosed,
  type TaskOccurrenceReopened,
  type TaskOccurrenceRescheduled,
  type TaskOccurrenceScheduled,
  type TaskOutboxRecord,
  type TaskSeriesCancelled,
} from "./task/events";
export { SERIES_WINDOW_DAYS } from "./task/series";
export { createTaskModule, type TaskModule, type TaskModuleDeps } from "./task/module";
export type { AgendaFilter, BoardFilter } from "./task/queries";
export type {
  TaskCommandDb,
  TaskDatabase,
  TaskEventOutbox,
  TaskSpacePort,
  TaskTransaction,
} from "./task/ports";
export {
  task,
  taskCompletion,
  taskOccurrence,
  taskRectification,
  type TaskOccurrenceRow,
  type TaskRow,
} from "./task/schema";

// Il core arriva con M1: Space e Task.
export const CORE_MODULE = "core" as const;
