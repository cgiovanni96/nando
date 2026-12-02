import { z } from "zod";

import { successEnvelopeSchema, uuidV7Schema } from "@api/http/envelope";
import {
  EXAMPLE_COMMAND_ID,
  EXAMPLE_OCCURRENCE_ID,
  EXAMPLE_TIME_ZONE,
  EXAMPLE_TIMESTAMP,
  taskDtoFactory,
  taskDtoSchema,
} from "@api/http/tasks/contract/shared";

/** «Salta le precedenti»: l'occorrenza in ritardo da cui si salta all'indietro. */
export const skipEarlierRequestSchema = z.object({
  commandId: uuidV7Schema,
  occurrenceId: z.uuid(),
});

/** L'occorrenza indicata, invariata, e quante occorrenze precedenti sono state saltate. */
export const skipEarlierDataSchema = z.object({
  task: taskDtoSchema,
  skippedCount: z.number().int().min(0),
});

export const skipEarlierResponseSchema = successEnvelopeSchema(skipEarlierDataSchema);

export type SkipEarlierRequest = z.infer<typeof skipEarlierRequestSchema>;
export type SkipEarlierData = z.infer<typeof skipEarlierDataSchema>;

export function skipEarlierRequestFactory(
  overrides: Partial<SkipEarlierRequest> = {},
): SkipEarlierRequest {
  return skipEarlierRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    occurrenceId: EXAMPLE_OCCURRENCE_ID,
    ...overrides,
  });
}

export const skipEarlierRequestExample = skipEarlierRequestFactory();

export const skipEarlierResponseExample = skipEarlierResponseSchema.parse({
  ok: true,
  data: {
    task: taskDtoFactory({
      title: "Meditare 10 minuti",
      recurrenceRule: "FREQ=DAILY",
      recurrence: {
        freq: "daily",
        interval: 1,
        byWeekday: [],
        end: null,
        label: [{ key: "task.recurrence.frequency.daily", params: { count: 1 } }],
      },
      schedule: { allDay: true, from: null, to: "2026-11-11", timeZone: EXAMPLE_TIME_ZONE },
      version: 2,
      updatedAt: EXAMPLE_TIMESTAMP,
    }),
    skippedCount: 6,
  },
});
