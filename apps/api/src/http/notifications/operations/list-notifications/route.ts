import type { NotificationModule } from "@nando/core";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { toNotificationDto } from "@api/http/notifications/mapper";
import { jsonResponse } from "@api/http/openapi";
import { queryErrorResponses, validateQuery } from "@api/http/route-support";
import type { ApiEnv } from "@api/http/types";
import {
  listNotificationsQuerySchema,
  notificationListResponseExample,
  notificationListResponseSchema,
} from "./contract";

const path = "/api/notifications";

export function createListNotificationsRoute(notifications: NotificationModule) {
  return new Hono<ApiEnv>().get(
    path,
    describeRoute({
      tags: ["notifications"],
      summary: "Elenca le notifiche attive",
      description:
        "Query senza effetti per il centro notifiche: restituisce le notifiche né dismesse né " +
        "risolte, dalla più recente, lette comprese. `unreadCount` è il badge: conta le non " +
        "lette e non risolte su tutte le pagine, quindi mai le dismesse. La paginazione usa " +
        "`cursor` e `limit` (default 50, massimo 100).",
      responses: {
        200: jsonResponse(
          "Notifiche attive e conteggio del badge.",
          notificationListResponseSchema,
          notificationListResponseExample,
        ),
        ...queryErrorResponses,
      },
    }),
    validateQuery(path, listNotificationsQuerySchema),
    async (c) => {
      const query = c.req.valid("query");
      const page = await notifications.queries.listActive({
        recipientId: c.get("actorId"),
        cursor: query.cursor ?? null,
        limit: query.limit,
      });

      return c.json(
        notificationListResponseSchema.parse({
          ok: true,
          data: {
            items: page.items.map(toNotificationDto),
            nextCursor: page.nextCursor,
            unreadCount: page.unreadCount,
          },
        }),
        200,
      );
    },
  );
}
