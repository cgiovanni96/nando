import type { NotificationModule } from "@nando/core";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { unwrapResult } from "@api/http/errors";
import {
  notificationCommandRequestExample,
  notificationCommandRequestSchema,
  notificationIdParamsSchema,
  notificationResponseSchema,
} from "@api/http/notifications/contract/shared";
import { toNotificationDto } from "@api/http/notifications/mapper";
import { jsonRequestBody, jsonResponse } from "@api/http/openapi";
import {
  commandErrorResponses,
  commandResponse,
  notFoundResponse,
  validateJson,
  validateParam,
} from "@api/http/route-support";
import type { ApiDeps, ApiEnv } from "@api/http/types";
import { dismissNotificationResponseExample } from "./contract";

const path = "/api/notifications/:notificationId/dismiss";

export function createDismissNotificationRoute(deps: ApiDeps, notifications: NotificationModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["notifications"],
      summary: "Dismette una notifica",
      description:
        "Comando idempotente: toglie la notifica dal centro. Dismiss implica read: se non era " +
        "letta riceve anche `readAt`, quindi esce dal badge. La notifica resta nella storia fino " +
        "alla retention di 30 giorni. Una notifica già dismessa resta invariata.",
      requestBody: jsonRequestBody(
        notificationCommandRequestSchema,
        notificationCommandRequestExample,
      ),
      responses: {
        200: jsonResponse(
          "Notifica dismessa o replay dello stesso comando.",
          notificationResponseSchema,
          dismissNotificationResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Notifica assente, purgata o di un altro destinatario."),
      },
    }),
    validateParam(path, notificationIdParamsSchema),
    validateJson(path, notificationCommandRequestSchema),
    async (c) => {
      const { notificationId } = c.req.valid("param");
      const payload = c.req.valid("json");
      const recipientId = c.get("actorId");

      return commandResponse(c, deps, {
        commandName: "notification.dismiss",
        commandId: payload.commandId,
        payload: { notificationId },
        responseSchema: notificationResponseSchema,
        execute: async (tx) => {
          const result = await notifications.commands.dismiss({ notificationId, recipientId }, tx);
          const dismissed = unwrapResult(result);

          return toNotificationDto(dismissed);
        },
      });
    },
  );
}
