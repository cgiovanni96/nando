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
import { readNotificationResponseExample } from "./contract";

const path = "/api/notifications/:notificationId/read";

export function createReadNotificationRoute(deps: ApiDeps, notifications: NotificationModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["notifications"],
      summary: "Segna una notifica come letta",
      description:
        "Comando idempotente: imposta `readAt` e toglie la notifica dal badge. La notifica resta " +
        "nel centro finché non viene dismessa o risolta. Una notifica già letta resta invariata.",
      requestBody: jsonRequestBody(
        notificationCommandRequestSchema,
        notificationCommandRequestExample,
      ),
      responses: {
        200: jsonResponse(
          "Notifica letta o replay dello stesso comando.",
          notificationResponseSchema,
          readNotificationResponseExample,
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
        commandName: "notification.read",
        commandId: payload.commandId,
        payload: { notificationId },
        responseSchema: notificationResponseSchema,
        execute: async (tx) => {
          const result = await notifications.commands.markRead({ notificationId, recipientId }, tx);
          const read = unwrapResult(result);

          return toNotificationDto(read);
        },
      });
    },
  );
}
