import type { NotificationModule } from "@nando/core";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { unwrapResult } from "@api/http/errors";
import {
  notificationCommandRequestExample,
  notificationCommandRequestSchema,
} from "@api/http/notifications/contract/shared";
import { jsonRequestBody, jsonResponse } from "@api/http/openapi";
import { commandErrorResponses, commandResponse, validateJson } from "@api/http/route-support";
import type { ApiDeps, ApiEnv } from "@api/http/types";
import {
  readAllNotificationsResponseExample,
  readAllNotificationsResponseSchema,
} from "./contract";

const path = "/api/notifications/read-all";

export function createReadAllNotificationsRoute(deps: ApiDeps, notifications: NotificationModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["notifications"],
      summary: "Segna tutte le notifiche come lette",
      description:
        "Comando idempotente: segna come lette le notifiche attive non lette e azzera il badge. " +
        "Le notifiche restano nel centro. `updated` conta quelle cambiate; un replay dello " +
        "stesso `commandId` restituisce lo stesso numero.",
      requestBody: jsonRequestBody(
        notificationCommandRequestSchema,
        notificationCommandRequestExample,
      ),
      responses: {
        200: jsonResponse(
          "Notifiche segnate come lette.",
          readAllNotificationsResponseSchema,
          readAllNotificationsResponseExample,
        ),
        ...commandErrorResponses,
      },
    }),
    validateJson(path, notificationCommandRequestSchema),
    async (c) => {
      const payload = c.req.valid("json");
      const recipientId = c.get("actorId");

      return commandResponse(c, deps, {
        commandName: "notification.read-all",
        commandId: payload.commandId,
        payload: {},
        responseSchema: readAllNotificationsResponseSchema,
        execute: async (tx) => {
          const result = await notifications.commands.markAllRead({ recipientId }, tx);

          return unwrapResult(result);
        },
      });
    },
  );
}
