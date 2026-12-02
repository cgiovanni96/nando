import {
  notificationDtoFactory,
  notificationResponseSchema,
} from "@api/http/notifications/contract/shared";

export const dismissNotificationResponseExample = notificationResponseSchema.parse({
  ok: true,
  data: notificationDtoFactory({
    readAt: "2026-11-30T08:32:00.000Z",
    dismissedAt: "2026-11-30T08:32:00.000Z",
  }),
});
