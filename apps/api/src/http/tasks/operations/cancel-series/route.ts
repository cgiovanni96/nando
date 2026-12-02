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
} from "@api/http/route-support";
import type { ApiDeps, ApiEnv } from "@api/http/types";
import { taskIdParamsSchema, taskResponseSchema } from "@api/http/tasks/contract/shared";
import { toTaskDto } from "@api/http/tasks/mapper";
import {
  cancelSeriesRequestExample,
  cancelSeriesRequestSchema,
  cancelledSeriesResponseExample,
} from "./contract";

const path = "/api/tasks/:taskId/cancel-series";

export function createCancelSeriesRoute(deps: ApiDeps, tasks: TaskModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["tasks"],
      summary: "Cancella una serie",
      description:
        "Comando idempotente: chiude come `cancelled` tutte le occorrenze future `open` e " +
        "scrive `endedAt`, pubblicando l'evento di serie per le Notifications. Le occorrenze " +
        "passate restano aperte finché non vengono chiuse. Un task senza regola restituisce " +
        "422; un replay su una serie già cancellata restituisce lo stesso risultato senza " +
        "scrivere nuovi eventi.",
      requestBody: jsonRequestBody(cancelSeriesRequestSchema, cancelSeriesRequestExample),
      responses: {
        200: jsonResponse(
          "Serie cancellata o replay dello stesso comando.",
          taskResponseSchema,
          cancelledSeriesResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Task assente o cancellato."),
        422: domainRuleViolationResponse("Il task non è una serie."),
      },
    }),
    validateParam(path, taskIdParamsSchema),
    validateJson(path, cancelSeriesRequestSchema),
    async (c) => {
      const { taskId } = c.req.valid("param");
      const payload = c.req.valid("json");

      return commandResponse(c, deps, {
        commandName: "task.cancelSeries",
        commandId: payload.commandId,
        payload: { taskId },
        responseSchema: taskResponseSchema,
        execute: async (tx) => {
          const result = await tasks.commands.cancelSeries({ taskId }, tx);
          const cancelled = unwrapResult(result);

          return toTaskDto(cancelled);
        },
      });
    },
  );
}
