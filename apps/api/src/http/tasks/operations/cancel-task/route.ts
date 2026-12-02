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
import {
  occurrenceCommandRequestExample,
  occurrenceCommandRequestSchema,
  taskIdParamsSchema,
  taskResponseSchema,
} from "@api/http/tasks/contract/shared";
import { toTaskDto } from "@api/http/tasks/mapper";
import { cancelledTaskResponseExample } from "./contract";

const path = "/api/tasks/:taskId/cancel";

export function createCancelTaskRoute(deps: ApiDeps, tasks: TaskModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["tasks"],
      summary: "Cancella un task",
      description:
        "Comando di intento idempotente: porta l'occorrenza da `open` o `in_progress` a `cancelled`, " +
        "senza Completion. " +
        "Cancellare un task già cancellato restituisce lo stesso risultato; uno stato " +
        "`completed` o `skipped` è terminale e restituisce 422. Un task completato si " +
        "rettifica, non si cancella (ADR-0004). " +
        "`occurrenceId` indirizza l'occorrenza: è obbligatorio su una serie e senza " +
        "restituisce 400 `validation_error`; un'occorrenza di un altro task restituisce 404 " +
        "`not_found`.",
      requestBody: jsonRequestBody(occurrenceCommandRequestSchema, occurrenceCommandRequestExample),
      responses: {
        200: jsonResponse(
          "Task cancellato o replay dello stesso comando.",
          taskResponseSchema,
          cancelledTaskResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Task assente o cancellato."),
        422: domainRuleViolationResponse("Transizione di stato non ammessa."),
      },
    }),
    validateParam(path, taskIdParamsSchema),
    validateJson(path, occurrenceCommandRequestSchema),
    async (c) => {
      const { taskId } = c.req.valid("param");
      const payload = c.req.valid("json");

      return commandResponse(c, deps, {
        commandName: "task.cancel",
        commandId: payload.commandId,
        payload: {
          taskId,
          ...(payload.occurrenceId ? { occurrenceId: payload.occurrenceId } : {}),
        },
        responseSchema: taskResponseSchema,
        execute: async (tx) => {
          const result = await tasks.commands.cancel(
            { taskId, ...(payload.occurrenceId ? { occurrenceId: payload.occurrenceId } : {}) },
            tx,
          );
          const cancelled = unwrapResult(result);

          return toTaskDto(cancelled);
        },
      });
    },
  );
}
