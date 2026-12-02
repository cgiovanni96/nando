import type { TaskModule } from "@nando/core";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { unwrapResult } from "@api/http/errors";
import { jsonRequestBody, jsonResponse } from "@api/http/openapi";
import {
  commandErrorResponses,
  commandResponse,
  domainRuleViolationResponse,
  notFoundResponse,
  validateJson,
  validateParam,
  versionConflictResponse,
} from "@api/http/route-support";
import type { ApiDeps, ApiEnv } from "@api/http/types";
import { taskIdParamsSchema, taskResponseSchema } from "@api/http/tasks/contract/shared";
import { toTaskDto } from "@api/http/tasks/mapper";
import {
  setReminderRequestExample,
  setReminderRequestSchema,
  setReminderResponseExample,
} from "./contract";

const path = "/api/tasks/:taskId/set-reminder";

export function createSetReminderRoute(deps: ApiDeps, tasks: TaskModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["tasks"],
      summary: "Imposta il promemoria di un task",
      description:
        "Comando idempotente con controllo di `version`: imposta il promemoria, che vale per " +
        "tutte le occorrenze della serie. `default` usa gli offset delle preferenze, `custom` " +
        "`reminderOffsetMinutes` prima della scadenza o dell'inizio (0 = al momento; per un " +
        "all-day il riferimento sono le 08:00 locali), `none` spegne dueSoon e starts: l'overdue " +
        "resta. Le occorrenze aperte riprogrammano i promemoria non ancora scattati. Un offset " +
        "con `default` o `none`, o senza con `custom`, restituisce 400 `validation_error`.",
      requestBody: jsonRequestBody(setReminderRequestSchema, setReminderRequestExample),
      responses: {
        200: jsonResponse(
          "Promemoria impostato o replay dello stesso comando.",
          taskResponseSchema,
          setReminderResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Task non trovato."),
        409: versionConflictResponse(),
        422: domainRuleViolationResponse("Space archiviato in sola lettura."),
      },
    }),
    validateParam(path, taskIdParamsSchema),
    validateJson(path, setReminderRequestSchema),
    async (c) => {
      const { taskId } = c.req.valid("param");
      const payload = c.req.valid("json");
      const input = {
        taskId,
        expectedVersion: payload.expectedVersion,
        reminderMode: payload.reminderMode,
        reminderOffsetMinutes: payload.reminderOffsetMinutes,
      };

      return commandResponse(c, deps, {
        commandName: "task.set-reminder",
        commandId: payload.commandId,
        payload: input,
        responseSchema: taskResponseSchema,
        execute: async (tx) => {
          const result = await tasks.commands.setReminder(input, tx);
          const updated = unwrapResult(result);

          return toTaskDto(updated);
        },
      });
    },
  );
}
