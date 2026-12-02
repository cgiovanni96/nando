import {
  occurrenceCommandRequestExample,
  occurrenceCommandRequestSchema,
  taskDtoFactory,
  taskResponseSchema,
} from "@api/http/tasks/contract/shared";

export const startTaskRequestSchema = occurrenceCommandRequestSchema;
export const startTaskRequestExample = occurrenceCommandRequestExample;

export const startedTaskResponseExample = taskResponseSchema.parse({
  ok: true,
  data: taskDtoFactory({
    status: "in_progress",
    version: 2,
    updatedAt: "2026-11-12T10:00:00.000Z",
  }),
});
