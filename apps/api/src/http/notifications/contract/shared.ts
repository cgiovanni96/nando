// Forme wire condivise dalle operazioni del centro notifiche.
//
// Le operazioni aggiungono i propri schemi in `contract.ts`; qui restano DTO,
// parametri e comandi che più operazioni usano.

import {
  MAX_REMINDER_OFFSET_MINUTES,
  NOTIFICATION_PRIORITIES,
  NOTIFICATION_SOURCES,
  RESOLUTION_REASONS,
} from "@nando/core";
import { z } from "zod";

import { entityRefSchema, successEnvelopeSchema, uuidV7Schema } from "@api/http/envelope";

export const EXAMPLE_COMMAND_ID = "0199a4c2-7a10-7000-8000-000000000001";
export const EXAMPLE_NOTIFICATION_ID = "0199a4c2-7a10-7000-8000-000000000601";
export const EXAMPLE_OLDER_NOTIFICATION_ID = "0199a4c2-7a10-7000-8000-000000000602";
export const EXAMPLE_ENTITY_ID = "0199a4c2-7a10-7000-8000-000000000501";
export const EXAMPLE_TIMESTAMP = "2026-11-30T08:30:00.000Z";

export const notificationDtoSchema = z.object({
  id: z.uuid(),
  source: z.enum(NOTIFICATION_SOURCES),
  entityRef: entityRefSchema,
  trigger: z.string().min(1),
  title: z.string().min(1),
  body: z.string(),
  deepLink: z.string().nullable(),
  priority: z.enum(NOTIFICATION_PRIORITIES),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
  dismissedAt: z.iso.datetime().nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  resolutionReason: z.enum(RESOLUTION_REASONS).nullable(),
});

export const notificationIdParamsSchema = z.object({
  notificationId: z.uuid(),
});

export const notificationCommandRequestSchema = z.object({
  commandId: uuidV7Schema,
});

export const notificationResponseSchema = successEnvelopeSchema(notificationDtoSchema);

export type NotificationDto = z.infer<typeof notificationDtoSchema>;
export type NotificationCommandRequest = z.infer<typeof notificationCommandRequestSchema>;

export function notificationDtoFactory(overrides: Partial<NotificationDto> = {}): NotificationDto {
  return notificationDtoSchema.parse({
    id: EXAMPLE_NOTIFICATION_ID,
    source: "tasks",
    entityRef: { type: "task_occurrence", id: EXAMPLE_ENTITY_ID },
    trigger: "task.dueSoon",
    title: "Pagare l'affitto",
    body: "Scade oggi alle 09:00.",
    deepLink: "/tasks/0199a4c2-7a10-7000-8000-000000000301",
    priority: "normal",
    createdAt: EXAMPLE_TIMESTAMP,
    readAt: null,
    dismissedAt: null,
    resolvedAt: null,
    resolutionReason: null,
    ...overrides,
  });
}

export function notificationCommandRequestFactory(
  overrides: Partial<NotificationCommandRequest> = {},
): NotificationCommandRequest {
  return notificationCommandRequestSchema.parse({ commandId: EXAMPLE_COMMAND_ID, ...overrides });
}

export const notificationCommandRequestExample = notificationCommandRequestFactory();

/**
 * Offset in minuti: 0 = al momento, al massimo una settimana. Lo stesso
 * schema valida la lettura e la modifica delle preferenze.
 */
export const reminderOffsetSchema = z.number().int().min(0).max(MAX_REMINDER_OFFSET_MINUTES);

export const notificationSettingsDtoSchema = z.object({
  allDayOffsetMinutes: reminderOffsetSchema,
  allDayReferenceTime: z.string().regex(/^\d{2}:\d{2}$/),
  timedOffsetMinutes: reminderOffsetSchema,
  timeZone: z.string().min(1),
  /** 0 finché le preferenze non sono mai state salvate. */
  version: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime().nullable(),
});

export const notificationSettingsResponseSchema = successEnvelopeSchema(
  notificationSettingsDtoSchema,
);

export type NotificationSettingsDto = z.infer<typeof notificationSettingsDtoSchema>;

export function notificationSettingsDtoFactory(
  overrides: Partial<NotificationSettingsDto> = {},
): NotificationSettingsDto {
  return notificationSettingsDtoSchema.parse({
    allDayOffsetMinutes: 1440,
    allDayReferenceTime: "08:00",
    timedOffsetMinutes: 30,
    timeZone: "Europe/Rome",
    version: 0,
    updatedAt: null,
    ...overrides,
  });
}
