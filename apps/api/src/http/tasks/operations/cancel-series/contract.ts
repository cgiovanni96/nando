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

export const cancelSeriesRequestSchema = z.object({
  commandId: uuidV7Schema,
});

export type CancelSeriesRequest = z.infer<typeof cancelSeriesRequestSchema>;

export function cancelSeriesRequestFactory(
  overrides: Partial<CancelSeriesRequest> = {},
): CancelSeriesRequest {
  return cancelSeriesRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    ...overrides,
  });
}

export const cancelSeriesRequestExample = cancelSeriesRequestFactory();

/** La serie è chiusa: `endedAt` è scritto e la regola resta leggibile. */
export const cancelledSeriesResponseExample = taskResponseSchema.parse({
  ok: true,
  data: taskDtoFactory({
    schedule: exampleSchedule,
    recurrenceRule: EXAMPLE_RECURRENCE_RULE,
    recurrence: exampleRecurrence,
    endedAt: EXAMPLE_TIMESTAMP,
    version: 3,
    updatedAt: EXAMPLE_TIMESTAMP,
  }),
});
