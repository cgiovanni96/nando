import {
  notificationDtoFactory,
  notificationResponseSchema,
} from "@api/http/notifications/contract/shared";

export const readNotificationResponseExample = notificationResponseSchema.parse({
  ok: true,
  data: notificationDtoFactory({ readAt: "2026-11-30T08:31:00.000Z" }),
});
