// Superficie pubblica del contratto del gruppo Task.
//
// I contract delle operazioni importano `./shared`, mai questo barrel, così
// non si creano cicli. Test, esempi e strumenti importano da qui.

export {
  EXAMPLE_COMMAND_ID,
  EXAMPLE_DUE_AT,
  EXAMPLE_TASK_ID,
  EXAMPLE_TASK_SPACE_ID,
  EXAMPLE_TIME_ZONE,
  EXAMPLE_TIMESTAMP,
  exampleRecurrence,
  exampleSchedule,
  recurrenceDtoSchema,
  scheduleDtoSchema,
  scheduleInputSchema,
  taskCommandRequestExample,
  taskCommandRequestFactory,
  taskCommandRequestSchema,
  taskDtoFactory,
  taskDtoSchema,
  taskIdParamsSchema,
  taskResponseExample,
  taskResponseSchema,
  taskStatusSchema,
  taskTitleSchema,
  type RecurrenceDto,
  type ScheduleDto,
  type ScheduleInputDto,
  type TaskCommandRequest,
  type TaskDto,
} from "./shared";
export {
  listTasksQuerySchema,
  taskListDataSchema,
  taskListResponseExample,
  taskListResponseSchema,
} from "@api/http/tasks/operations/list-tasks/contract";
export { getTaskResponseExample } from "@api/http/tasks/operations/get-task/contract";
export {
  createTaskRequestExample,
  createTaskRequestFactory,
  createTaskRequestSchema,
  type CreateTaskRequest,
} from "@api/http/tasks/operations/create-task/contract";
export {
  updateTaskRequestExample,
  updateTaskRequestFactory,
  updateTaskRequestSchema,
  updatedTaskResponseExample,
  type UpdateTaskRequest,
} from "@api/http/tasks/operations/update-task/contract";
export { completedTaskResponseExample } from "@api/http/tasks/operations/complete-task/contract";
export {
  startTaskRequestExample,
  startTaskRequestSchema,
  startedTaskResponseExample,
} from "@api/http/tasks/operations/start-task/contract";
export {
  markTodoTaskRequestExample,
  markTodoTaskRequestSchema,
  markedTodoTaskResponseExample,
} from "@api/http/tasks/operations/mark-todo-task/contract";
export {
  reopenTaskRequestExample,
  reopenTaskRequestFactory,
  reopenTaskRequestSchema,
  reopenedTaskResponseExample,
  type ReopenTaskRequest,
} from "@api/http/tasks/operations/reopen-task/contract";
export {
  taskHistoryEntrySchema,
  taskHistoryResponseExample,
  taskHistoryResponseSchema,
  type TaskHistoryEntryDto,
} from "@api/http/tasks/operations/task-history/contract";
export { skippedTaskResponseExample } from "@api/http/tasks/operations/skip-task/contract";
export {
  skipEarlierDataSchema,
  skipEarlierRequestExample,
  skipEarlierRequestFactory,
  skipEarlierRequestSchema,
  skipEarlierResponseExample,
  skipEarlierResponseSchema,
  type SkipEarlierData,
  type SkipEarlierRequest,
} from "@api/http/tasks/operations/skip-earlier/contract";
export { cancelledTaskResponseExample } from "@api/http/tasks/operations/cancel-task/contract";
export {
  moveTaskRequestExample,
  moveTaskRequestFactory,
  moveTaskRequestSchema,
  movedTaskResponseExample,
  type MoveTaskRequest,
} from "@api/http/tasks/operations/move-task/contract";
export { deletedTaskResponseExample } from "@api/http/tasks/operations/delete-task/contract";
export { restoredTaskResponseExample } from "@api/http/tasks/operations/restore-task/contract";
export {
  setRecurrenceRequestExample,
  setRecurrenceRequestFactory,
  setRecurrenceRequestSchema,
  setRecurrenceResponseExample,
  type SetRecurrenceRequest,
} from "@api/http/tasks/operations/set-recurrence/contract";
export {
  rescheduledTaskResponseExample,
  rescheduleScopeSchema,
  rescheduleTaskRequestExample,
  rescheduleTaskRequestFactory,
  rescheduleTaskRequestSchema,
  type RescheduleTaskRequest,
} from "@api/http/tasks/operations/reschedule-task/contract";
export {
  setReminderRequestExample,
  setReminderRequestFactory,
  setReminderRequestSchema,
  setReminderResponseExample,
  type SetReminderRequest,
} from "@api/http/tasks/operations/set-reminder/contract";
export {
  removeRecurrenceRequestExample,
  removeRecurrenceRequestFactory,
  removeRecurrenceRequestSchema,
  removedRecurrenceResponseExample,
  type RemoveRecurrenceRequest,
} from "@api/http/tasks/operations/remove-recurrence/contract";
export {
  cancelSeriesRequestExample,
  cancelSeriesRequestFactory,
  cancelSeriesRequestSchema,
  cancelledSeriesResponseExample,
  type CancelSeriesRequest,
} from "@api/http/tasks/operations/cancel-series/contract";
