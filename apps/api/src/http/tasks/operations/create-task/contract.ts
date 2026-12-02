import { z } from "zod";

import { uuidV7Schema } from "@api/http/envelope";
import {
  EXAMPLE_COMMAND_ID,
  scheduleInputSchema,
  taskTitleSchema,
} from "@api/http/tasks/contract/shared";

export const createTaskRequestSchema = z.object({
  commandId: uuidV7Schema,
  title: taskTitleSchema,
  spaceId: z.uuid().nullable(),
  schedule: scheduleInputSchema.nullable(),
  /** RRULE serializzata: con uno Schedule il task diventa una serie. */
  recurrenceRule: z.string().min(1).nullable().default(null),
});

export type CreateTaskRequest = z.infer<typeof createTaskRequestSchema>;

export function createTaskRequestFactory(
  overrides: Partial<CreateTaskRequest> = {},
): CreateTaskRequest {
  return createTaskRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    title: "Comprare il pane",
    spaceId: null,
    schedule: null,
    recurrenceRule: null,
    ...overrides,
  });
}

export const createTaskRequestExample = createTaskRequestFactory();
