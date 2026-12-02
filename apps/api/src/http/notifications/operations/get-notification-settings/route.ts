import type { NotificationModule } from "@nando/core";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { notificationSettingsResponseSchema } from "@api/http/notifications/contract/shared";
import { toNotificationSettingsDto } from "@api/http/notifications/mapper";
import { jsonResponse } from "@api/http/openapi";
import { queryErrorResponses } from "@api/http/route-support";
import type { ApiEnv } from "@api/http/types";
import { notificationSettingsResponseExample } from "./contract";

const path = "/api/notifications/settings";

export function createGetNotificationSettingsRoute(notifications: NotificationModule) {
  return new Hono<ApiEnv>().get(
    path,
    describeRoute({
      tags: ["notifications"],
      summary: "Legge gli offset di default dei promemoria",
      description:
        "Query senza effetti: restituisce gli offset di default per tipo di Schedule. Un " +
        "all-day conta `allDayOffsetMinutes` a ritroso dalle `allDayReferenceTime` locali del " +
        "giorno; un timed conta `timedOffsetMinutes` prima dell'orario. Finché non sono mai " +
        "state salvate valgono 1440 e 30 minuti, con `version` 0 e `updatedAt` null.",
      responses: {
        200: jsonResponse(
          "Offset di default correnti.",
          notificationSettingsResponseSchema,
          notificationSettingsResponseExample,
        ),
        ...queryErrorResponses,
      },
    }),
    async (c) => {
      const settings = await notifications.queries.settings(c.get("actorId"));

      return c.json(
        notificationSettingsResponseSchema.parse({
          ok: true,
          data: toNotificationSettingsDto(settings),
        }),
        200,
      );
    },
  );
}
