import { MAX_TASK_REMINDER_OFFSET_MINUTES, REMINDER_MODES } from "@nando/core";
import { z } from "zod";

import { uuidV7Schema } from "@api/http/envelope";
import {
  EXAMPLE_COMMAND_ID,
  EXAMPLE_TIMESTAMP,
  taskDtoFactory,
  taskResponseSchema,
} from "@api/http/tasks/contract/shared";

/**
 * Promemoria del Task: `custom` vuole `reminderOffsetMinutes` fra 0 e una
 * settimana, `default` e `none` vogliono `null`. Il dominio rifiuta le altre
 * combinazioni con 400.
 */
export const setReminderRequestSchema = z.object({
  commandId: uuidV7Schema,
  expectedVersion: z.number().int().positive(),
  reminderMode: z.enum(REMINDER_MODES),
  reminderOffsetMinutes: z.number().int().min(0).max(MAX_TASK_REMINDER_OFFSET_MINUTES).nullable(),
});

export type SetReminderRequest = z.infer<typeof setReminderRequestSchema>;

export function setReminderRequestFactory(
  overrides: Partial<SetReminderRequest> = {},
): SetReminderRequest {
  return setReminderRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    expectedVersion: 1,
    reminderMode: "custom",
    reminderOffsetMinutes: 60,
    ...overrides,
  });
}

export const setReminderRequestExample = setReminderRequestFactory();

export const setReminderResponseExample = taskResponseSchema.parse({
  ok: true,
  data: taskDtoFactory({
    reminderMode: "custom",
    reminderOffsetMinutes: 60,
    version: 2,
    updatedAt: EXAMPLE_TIMESTAMP,
  }),
});
