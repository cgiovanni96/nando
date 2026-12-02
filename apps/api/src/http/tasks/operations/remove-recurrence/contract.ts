import { z } from "zod";

import { uuidV7Schema } from "@api/http/envelope";
import {
  EXAMPLE_COMMAND_ID,
  EXAMPLE_TIMESTAMP,
  exampleSchedule,
  taskDtoFactory,
  taskResponseSchema,
} from "@api/http/tasks/contract/shared";

export const removeRecurrenceRequestSchema = z.object({
  commandId: uuidV7Schema,
});

export type RemoveRecurrenceRequest = z.infer<typeof removeRecurrenceRequestSchema>;

export function removeRecurrenceRequestFactory(
  overrides: Partial<RemoveRecurrenceRequest> = {},
): RemoveRecurrenceRequest {
  return removeRecurrenceRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    ...overrides,
  });
}

export const removeRecurrenceRequestExample = removeRecurrenceRequestFactory();

/** Resta la sola occorrenza ancora aperta: il task torna una tantum. */
export const removedRecurrenceResponseExample = taskResponseSchema.parse({
  ok: true,
  data: taskDtoFactory({
    schedule: exampleSchedule,
    recurrenceRule: null,
    version: 3,
    updatedAt: EXAMPLE_TIMESTAMP,
  }),
});
