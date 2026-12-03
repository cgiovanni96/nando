import {
  MAX_TASK_REMINDER_OFFSET_MINUTES,
  REMINDER_MODES,
  TASK_STATUSES,
  TASK_TITLE_MAX_LENGTH,
  WEEKDAYS,
} from "@nando/core";
import { z } from "zod";

import { successEnvelopeSchema, uuidV7Schema } from "@api/http/envelope";

export const EXAMPLE_COMMAND_ID = "0199a4c2-7a10-7000-8000-000000000001";
export const EXAMPLE_TASK_ID = "0199a4c2-7a10-7000-8000-000000000301";
export const EXAMPLE_TASK_SPACE_ID = "0199a4c2-7a10-7000-8000-000000000401";
export const EXAMPLE_OCCURRENCE_ID = "0199a4c2-7a10-7000-8000-000000000501";
export const EXAMPLE_TIMESTAMP = "2026-11-12T09:00:00.000Z";
export const EXAMPLE_DUE_AT = "2026-11-12T18:00:00.000Z";
export const EXAMPLE_TIME_ZONE = "Europe/Rome";
/** RRULE d'esempio: ogni lunedì e mercoledì. */
export const EXAMPLE_RECURRENCE_RULE = "FREQ=WEEKLY;BYDAY=MO,WE";

export const taskStatusSchema = z.enum(TASK_STATUSES);
export const taskTitleSchema = z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH);

/**
 * Schedule in ingresso (ADR-0004): `allDay` decide il tipo di `from` e `to`,
 * date `YYYY-MM-DD` oppure istanti ISO 8601. La timezone è quella del Task.
 */
export const scheduleInputSchema = z.discriminatedUnion("allDay", [
  z.object({ allDay: z.literal(true), from: z.iso.date().nullable(), to: z.iso.date() }),
  z.object({
    allDay: z.literal(false),
    from: z.iso.datetime().nullable(),
    to: z.iso.datetime(),
  }),
]);

/** Schedule in uscita: come l'ingresso, più la timezone IANA in cui si valuta. */
export const scheduleDtoSchema = z.discriminatedUnion("allDay", [
  z.object({
    allDay: z.literal(true),
    from: z.iso.date().nullable(),
    to: z.iso.date(),
    timeZone: z.string().min(1),
  }),
  z.object({
    allDay: z.literal(false),
    from: z.iso.datetime().nullable(),
    to: z.iso.datetime(),
    timeZone: z.string().min(1),
  }),
]);

export type ScheduleInputDto = z.infer<typeof scheduleInputSchema>;
export type ScheduleDto = z.infer<typeof scheduleDtoSchema>;

export const exampleSchedule: ScheduleDto = scheduleDtoSchema.parse({
  allDay: false,
  from: null,
  to: EXAMPLE_DUE_AT,
  timeZone: EXAMPLE_TIME_ZONE,
});

/**
 * Parte dell'etichetta della regola (NAS-162): una chiave i18n del client e i
 * suoi parametri, già nell'ordine in cui si leggono.
 */
export const recurrenceLabelPartSchema = z.object({
  key: z.string().min(1),
  params: z.record(z.string(), z.union([z.string(), z.number()])),
});

/**
 * Recurrence rule letta: gli stessi campi della RRULE del sottoinsieme, per
 * l'editor, più l'etichetta da tradurre. `byWeekday` è vuoto fuori da weekly.
 */
export const recurrenceDtoSchema = z.object({
  freq: z.enum(["daily", "weekly", "monthly", "yearly"]),
  interval: z.number().int().min(1),
  byWeekday: z.array(z.enum(WEEKDAYS)),
  end: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("count"), count: z.number().int().min(1) }),
      z.object({ kind: z.literal("untilDate"), until: z.iso.date() }),
      z.object({ kind: z.literal("untilInstant"), until: z.iso.datetime() }),
    ])
    .nullable(),
  label: z.array(recurrenceLabelPartSchema),
});

export type RecurrenceDto = z.infer<typeof recurrenceDtoSchema>;

/** La regola di `EXAMPLE_RECURRENCE_RULE` come la legge il client. */
export const exampleRecurrence: RecurrenceDto = recurrenceDtoSchema.parse({
  freq: "weekly",
  interval: 1,
  byWeekday: ["MO", "WE"],
  end: null,
  label: [
    { key: "task.recurrence.frequency.weekly", params: { count: 1 } },
    { key: "task.recurrence.weekday.mo", params: {} },
    { key: "task.recurrence.weekday.we", params: {} },
  ],
});

export const taskDtoSchema = z.object({
  id: z.uuid(),
  /** Occorrenza indirizzata dai comandi e dalle viste. */
  occurrenceId: z.uuid(),
  /** Serie di appartenenza: `id` del Task alla creazione. */
  seriesId: z.uuid(),
  /** RRULE serializzata; `null` per un task una tantum. */
  recurrenceRule: z.string().min(1).nullable(),
  /** `recurrenceRule` letta, con l'etichetta; `null` per un task una tantum. */
  recurrence: recurrenceDtoSchema.nullable(),
  /** Fine della serie; `null` finché la regola è attiva. */
  endedAt: z.iso.datetime().nullable(),
  title: z.string().min(1),
  status: taskStatusSchema,
  /** Exception: occorrenza modificata con «Solo questa», la regola non la cambia più. */
  isException: z.boolean(),
  /** Prima occorrenza della regola del Task: lo split qui vale come «Tutta la serie». */
  isFirstOccurrence: z.boolean(),
  schedule: scheduleDtoSchema.nullable(),
  timeZone: z.string().min(1),
  spaceId: z.uuid().nullable(),
  /** Promemoria del Task: `default`, `custom` con offset, `none` (solo overdue). */
  reminderMode: z.enum(REMINDER_MODES),
  /** Minuti prima del riferimento con `custom`, 0 = al momento; `null` altrimenti. */
  reminderOffsetMinutes: z.number().int().min(0).max(MAX_TASK_REMINDER_OFFSET_MINUTES).nullable(),
  version: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  deletedAt: z.iso.datetime().nullable(),
  restorableUntil: z.iso.datetime().nullable(),
});

export const taskIdParamsSchema = z.object({
  taskId: z.uuid(),
});

export const taskCommandRequestSchema = z.object({
  commandId: uuidV7Schema,
});

/**
 * Comando che indirizza una singola occorrenza: come `taskCommandRequestSchema`
 * più `occurrenceId`. `taskCommandRequestSchema` resta senza: move, delete e
 * restore non scelgono un'occorrenza.
 */
export const occurrenceCommandRequestSchema = taskCommandRequestSchema.extend({
  /** Occorrenza indirizzata; obbligatoria su una serie. */
  occurrenceId: z.uuid().optional(),
});

/** Query delle letture che possono indirizzare una singola occorrenza. */
export const occurrenceQuerySchema = z.object({
  occurrenceId: z.uuid().optional(),
});

export const taskResponseSchema = successEnvelopeSchema(taskDtoSchema);

export type TaskDto = z.infer<typeof taskDtoSchema>;
export type TaskCommandRequest = z.infer<typeof taskCommandRequestSchema>;
export type OccurrenceCommandRequest = z.infer<typeof occurrenceCommandRequestSchema>;

export function taskDtoFactory(overrides: Partial<TaskDto> = {}): TaskDto {
  return taskDtoSchema.parse({
    id: EXAMPLE_TASK_ID,
    occurrenceId: EXAMPLE_OCCURRENCE_ID,
    seriesId: EXAMPLE_TASK_ID,
    recurrenceRule: null,
    recurrence: null,
    endedAt: null,
    title: "Comprare il pane",
    status: "open",
    isException: false,
    isFirstOccurrence: false,
    schedule: null,
    timeZone: EXAMPLE_TIME_ZONE,
    spaceId: null,
    reminderMode: "default",
    reminderOffsetMinutes: null,
    version: 1,
    createdAt: EXAMPLE_TIMESTAMP,
    updatedAt: EXAMPLE_TIMESTAMP,
    deletedAt: null,
    restorableUntil: null,
    ...overrides,
  });
}

export function taskCommandRequestFactory(
  overrides: Partial<TaskCommandRequest> = {},
): TaskCommandRequest {
  return taskCommandRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    ...overrides,
  });
}

export const taskCommandRequestExample = taskCommandRequestFactory();

export function occurrenceCommandRequestFactory(
  overrides: Partial<OccurrenceCommandRequest> = {},
): OccurrenceCommandRequest {
  return occurrenceCommandRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    occurrenceId: EXAMPLE_OCCURRENCE_ID,
    ...overrides,
  });
}

export const occurrenceCommandRequestExample = occurrenceCommandRequestFactory();

export const taskResponseExample = taskResponseSchema.parse({
  ok: true,
  data: taskDtoFactory(),
});
