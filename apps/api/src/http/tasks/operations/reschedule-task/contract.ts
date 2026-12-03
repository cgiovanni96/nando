import { RESCHEDULE_SCOPES } from "@nando/core";
import { z } from "zod";

import { uuidV7Schema } from "@api/http/envelope";
import {
  EXAMPLE_COMMAND_ID,
  EXAMPLE_OCCURRENCE_ID,
  EXAMPLE_RECURRENCE_RULE,
  exampleRecurrence,
  EXAMPLE_TIME_ZONE,
  EXAMPLE_TIMESTAMP,
  scheduleInputSchema,
  taskDtoFactory,
  taskResponseSchema,
} from "@api/http/tasks/contract/shared";

/**
 * Scope di modifica di una serie: `occurrence` = «Solo questa», `series` =
 * «Tutta la serie», `following` = «Questa e le future».
 */
export const rescheduleScopeSchema = z.enum(RESCHEDULE_SCOPES);

export const rescheduleTaskRequestSchema = z.object({
  commandId: uuidV7Schema,
  occurrenceId: z.uuid(),
  expectedVersion: z.number().int().positive(),
  scope: rescheduleScopeSchema,
  /** Schedule nuovo dell'occorrenza indicata; una serie ne ha sempre uno. */
  schedule: scheduleInputSchema,
  /** Regola nuova; `null` tiene quella della serie. */
  recurrenceRule: z.string().min(1).nullable(),
});

export type RescheduleTaskRequest = z.infer<typeof rescheduleTaskRequestSchema>;

/** Esempio: «Tutta la serie» sposta le 10:00 alle 11:00. */
const EXAMPLE_RESCHEDULED_FROM = "2026-11-16T10:00:00.000Z";
const EXAMPLE_RESCHEDULED_TO = "2026-11-16T11:00:00.000Z";

export function rescheduleTaskRequestFactory(
  overrides: Partial<RescheduleTaskRequest> = {},
): RescheduleTaskRequest {
  return rescheduleTaskRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    occurrenceId: EXAMPLE_OCCURRENCE_ID,
    expectedVersion: 1,
    scope: "series",
    schedule: { allDay: false, from: EXAMPLE_RESCHEDULED_FROM, to: EXAMPLE_RESCHEDULED_TO },
    recurrenceRule: null,
    ...overrides,
  });
}

export const rescheduleTaskRequestExample = rescheduleTaskRequestFactory();

export const rescheduledTaskResponseExample = taskResponseSchema.parse({
  ok: true,
  data: taskDtoFactory({
    schedule: {
      allDay: false,
      from: EXAMPLE_RESCHEDULED_FROM,
      to: EXAMPLE_RESCHEDULED_TO,
      timeZone: EXAMPLE_TIME_ZONE,
    },
    recurrenceRule: EXAMPLE_RECURRENCE_RULE,
    recurrence: exampleRecurrence,
    version: 2,
    updatedAt: EXAMPLE_TIMESTAMP,
  }),
});
