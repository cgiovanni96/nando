import { z } from "zod";

import { successEnvelopeSchema } from "@api/http/envelope";
import {
  EXAMPLE_OLDER_NOTIFICATION_ID,
  notificationDtoFactory,
  notificationDtoSchema,
} from "@api/http/notifications/contract/shared";

export const listNotificationsQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const notificationListDataSchema = z.object({
  items: z.array(notificationDtoSchema),
  nextCursor: z.string().nullable(),
  unreadCount: z.number().int().nonnegative(),
});

export const notificationListResponseSchema = successEnvelopeSchema(notificationListDataSchema);

export type NotificationListData = z.infer<typeof notificationListDataSchema>;

export const notificationListResponseExample = notificationListResponseSchema.parse({
  ok: true,
  data: {
    items: [
      notificationDtoFactory(),
      notificationDtoFactory({
        id: EXAMPLE_OLDER_NOTIFICATION_ID,
        trigger: "task.overdue",
        title: "Rinnovare il passaporto",
        body: "È scaduto ieri.",
        priority: "high",
        createdAt: "2026-11-29T07:00:00.000Z",
        readAt: "2026-11-29T07:10:00.000Z",
      }),
    ],
    nextCursor: null,
    unreadCount: 1,
  },
});
