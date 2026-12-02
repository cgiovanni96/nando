import { z } from "zod";

import { uuidV7Schema } from "@api/http/envelope";
import {
  EXAMPLE_COMMAND_ID,
  EXAMPLE_RECURRENCE_RULE,
  exampleRecurrence,
  EXAMPLE_TIMESTAMP,
  exampleSchedule,
  taskDtoFactory,
  taskResponseSchema,
} from "@api/http/tasks/contract/shared";

/** Aggiunta della regola: serve solo il testo RRULE, validato dal dominio. */
export const setRecurrenceRequestSchema = z.object({
  commandId: uuidV7Schema,
  recurrenceRule: z.string().min(1),
});

export type SetRecurrenceRequest = z.infer<typeof setRecurrenceRequestSchema>;

export function setRecurrenceRequestFactory(
  overrides: Partial<SetRecurrenceRequest> = {},
): SetRecurrenceRequest {
  return setRecurrenceRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    recurrenceRule: EXAMPLE_RECURRENCE_RULE,
    ...overrides,
  });
}

export const setRecurrenceRequestExample = setRecurrenceRequestFactory();

export const setRecurrenceResponseExample = taskResponseSchema.parse({
  ok: true,
  data: taskDtoFactory({
    schedule: exampleSchedule,
    recurrenceRule: EXAMPLE_RECURRENCE_RULE,
    recurrence: exampleRecurrence,
    version: 2,
    updatedAt: EXAMPLE_TIMESTAMP,
  }),
});
