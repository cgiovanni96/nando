export { clampLimit, decodeCursor, encodeCursor, isUuid } from "./db/cursor";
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
  REMINDER_MODES,
  RESCHEDULE_SCOPES,
  MAX_TASK_REMINDER_OFFSET_MINUTES,
  reminderViolation,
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
  type ReminderMode,
  type RescheduleScope,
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
export { addDays, fromLocalDateTime, type LocalDateTime } from "./task/local-time";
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
  type TaskDeleted,
  type TaskEvent,
  type TaskOccurrenceClosed,
  type TaskOccurrenceReopened,
  type TaskOccurrenceRemoved,
  type TaskOccurrenceRescheduled,
  type TaskOccurrenceScheduled,
  type TaskOutboxRecord,
  type TaskReminderChanged,
  type TaskRestored,
  type TaskSeriesCancelled,
  type TaskTitleChanged,
} from "./task/events";
export { SERIES_WINDOW_DAYS } from "./task/series";
export {
  occurrenceTriggers,
  overdueAt,
  TASK_TRIGGER_KINDS,
  triggerDedupKey,
  triggerRequestId,
  triggerText,
  type ReminderSetting,
  type TaskTrigger,
  type TaskTriggerKind,
} from "./task/reminders";
export {
  createTaskNotificationProducer,
  TASK_NOTIFICATION_EVENT_TYPES,
  type ProducerEvent,
  type TaskNotificationProducer,
  type TaskNotificationProducerDeps,
} from "./task/notification-producer";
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
export {
  ALL_DAY_REFERENCE_TIME,
  DEFAULT_ALL_DAY_OFFSET_MINUTES,
  DEFAULT_TIMED_OFFSET_MINUTES,
  isActive,
  MAX_REMINDER_OFFSET_MINUTES,
  NOTIFICATION_BODY_MAX_LENGTH,
  NOTIFICATION_KEY_MAX_LENGTH,
  NOTIFICATION_PRIORITIES,
  NOTIFICATION_RETENTION_DAYS,
  NOTIFICATION_SOURCES,
  NOTIFICATION_TITLE_MAX_LENGTH,
  RESOLUTION_REASONS,
  SCHEDULED_NOTIFICATION_STATUSES,
  type EntityRef,
  type Notification,
  type NotificationPriority,
  type NotificationRequestInput,
  type NotificationSettings,
  type NotificationSettingsUpdate,
  type NotificationSource,
  type ReminderDefaults,
  type ResolutionReason,
  type ResolveTarget,
  type ScheduledNotification,
  type ScheduledNotificationStatus,
} from "./notification/domain";
export {
  toNotificationOutboxRecord,
  type NotificationEvent,
  type NotificationOutboxRecord,
  type NotificationSettingsChanged,
} from "./notification/events";
export {
  DISPATCH_BATCH_SIZE,
  type DispatchResult,
  type NotificationRef,
  type PurgeResult,
} from "./notification/commands";
export type { ActiveNotificationsFilter, ActiveNotificationsPage } from "./notification/queries";
export {
  createNotificationModule,
  type NotificationModule,
  type NotificationModuleDeps,
} from "./notification/module";
export type {
  NotificationCommandDb,
  NotificationDatabase,
  NotificationEventOutbox,
  NotificationRequestPort,
  NotificationTransaction,
  CancelPendingInput,
  ResolveInput,
  ResolveResult,
} from "./notification/ports";
export {
  notification,
  notificationSettings,
  scheduledNotification,
  type NotificationRow,
  type NotificationSettingsRow,
  type ScheduledNotificationRow,
} from "./notification/schema";

// Il core arriva con M1: Space e Task; M3 aggiunge Notifications.
export const CORE_MODULE = "core" as const;
