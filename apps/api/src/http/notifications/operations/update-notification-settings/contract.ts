import { z } from "zod";

import { uuidV7Schema } from "@api/http/envelope";
import {
  EXAMPLE_COMMAND_ID,
  notificationSettingsDtoFactory,
  notificationSettingsResponseSchema,
  reminderOffsetSchema,
} from "@api/http/notifications/contract/shared";

export const updateNotificationSettingsRequestSchema = z.object({
  commandId: uuidV7Schema,
  allDayOffsetMinutes: reminderOffsetSchema,
  timedOffsetMinutes: reminderOffsetSchema,
});

export type UpdateNotificationSettingsRequest = z.infer<
  typeof updateNotificationSettingsRequestSchema
>;

export function updateNotificationSettingsRequestFactory(
  overrides: Partial<UpdateNotificationSettingsRequest> = {},
): UpdateNotificationSettingsRequest {
  return updateNotificationSettingsRequestSchema.parse({
    commandId: EXAMPLE_COMMAND_ID,
    allDayOffsetMinutes: 720,
    timedOffsetMinutes: 15,
    ...overrides,
  });
}

export const updateNotificationSettingsRequestExample = updateNotificationSettingsRequestFactory();

export const updatedNotificationSettingsResponseExample = notificationSettingsResponseSchema.parse({
  ok: true,
  data: notificationSettingsDtoFactory({
    allDayOffsetMinutes: 720,
    timedOffsetMinutes: 15,
    version: 1,
    updatedAt: "2026-11-30T09:00:00.000Z",
  }),
});
