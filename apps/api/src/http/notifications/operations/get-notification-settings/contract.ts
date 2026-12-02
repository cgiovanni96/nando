import {
  notificationSettingsDtoFactory,
  notificationSettingsResponseSchema,
} from "@api/http/notifications/contract/shared";

/** Preferenze mai salvate: i default di ADR-0029, con `version` 0. */
export const notificationSettingsResponseExample = notificationSettingsResponseSchema.parse({
  ok: true,
  data: notificationSettingsDtoFactory(),
});
