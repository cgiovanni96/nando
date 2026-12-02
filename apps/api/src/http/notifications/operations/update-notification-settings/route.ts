import type { NotificationModule } from "@nando/core";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { unwrapResult } from "@api/http/errors";
import { notificationSettingsResponseSchema } from "@api/http/notifications/contract/shared";
import { toNotificationSettingsDto } from "@api/http/notifications/mapper";
import { jsonRequestBody, jsonResponse } from "@api/http/openapi";
import { commandErrorResponses, commandResponse, validateJson } from "@api/http/route-support";
import type { ApiDeps, ApiEnv } from "@api/http/types";
import {
  updatedNotificationSettingsResponseExample,
  updateNotificationSettingsRequestExample,
  updateNotificationSettingsRequestSchema,
} from "./contract";

const path = "/api/notifications/settings";

export function createUpdateNotificationSettingsRoute(
  deps: ApiDeps,
  notifications: NotificationModule,
) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["notifications"],
      summary: "Modifica gli offset di default dei promemoria",
      description:
        "Comando idempotente: salva gli offset di default per all-day e timed, interi fra 0 " +
        "(al momento) e 10080 minuti. Se cambiano, `version` sale e il comando pubblica " +
        "`NotificationSettingsChanged`: i promemoria pendenti dei task senza offset proprio si " +
        "spostano di conseguenza. Gli stessi valori non cambiano nulla.",
      requestBody: jsonRequestBody(
        updateNotificationSettingsRequestSchema,
        updateNotificationSettingsRequestExample,
      ),
      responses: {
        200: jsonResponse(
          "Offset salvati o replay dello stesso comando.",
          notificationSettingsResponseSchema,
          updatedNotificationSettingsResponseExample,
        ),
        ...commandErrorResponses,
      },
    }),
    validateJson(path, updateNotificationSettingsRequestSchema),
    async (c) => {
      const payload = c.req.valid("json");
      const userId = c.get("actorId");

      return commandResponse(c, deps, {
        commandName: "notification-settings.update",
        commandId: payload.commandId,
        payload: {
          allDayOffsetMinutes: payload.allDayOffsetMinutes,
          timedOffsetMinutes: payload.timedOffsetMinutes,
        },
        responseSchema: notificationSettingsResponseSchema,
        execute: async (tx) => {
          const result = await notifications.commands.updateSettings(
            {
              userId,
              allDayOffsetMinutes: payload.allDayOffsetMinutes,
              timedOffsetMinutes: payload.timedOffsetMinutes,
            },
            tx,
          );
          const saved = unwrapResult(result);

          return toNotificationSettingsDto(saved);
        },
      });
    },
  );
}
