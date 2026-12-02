import type { TaskModule } from "@nando/core";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { unwrapResult } from "@api/http/errors";
import { jsonRequestBody, jsonResponse } from "@api/http/openapi";
import {
  commandErrorResponses,
  commandResponse,
  notFoundResponse,
  validateJson,
  validateParam,
} from "@api/http/route-support";
import type { ApiDeps, ApiEnv } from "@api/http/types";
import { taskIdParamsSchema, taskResponseSchema } from "@api/http/tasks/contract/shared";
import { toTaskDto } from "@api/http/tasks/mapper";
import {
  removeRecurrenceRequestExample,
  removeRecurrenceRequestSchema,
  removedRecurrenceResponseExample,
} from "./contract";

const path = "/api/tasks/:taskId/remove-recurrence";

export function createRemoveRecurrenceRoute(deps: ApiDeps, tasks: TaskModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["tasks"],
      summary: "Toglie la regola di ricorrenza",
      description:
        "Comando idempotente: toglie la Recurrence rule e riporta il task a una tantum. Le " +
        "occorrenze future `open` diventano `cancelled`, tranne la prossima, che resta come " +
        "task una tantum; le occorrenze passate, quelle `in_progress` e la storia non " +
        "cambiano. Un task senza regola viene restituito invariato.",
      requestBody: jsonRequestBody(removeRecurrenceRequestSchema, removeRecurrenceRequestExample),
      responses: {
        200: jsonResponse(
          "Regola rimossa o replay dello stesso comando.",
          taskResponseSchema,
          removedRecurrenceResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Task assente o cancellato."),
      },
    }),
    validateParam(path, taskIdParamsSchema),
    validateJson(path, removeRecurrenceRequestSchema),
    async (c) => {
      const { taskId } = c.req.valid("param");
      const payload = c.req.valid("json");

      return commandResponse(c, deps, {
        commandName: "task.removeRecurrence",
        commandId: payload.commandId,
        payload: { taskId },
        responseSchema: taskResponseSchema,
        execute: async (tx) => {
          const result = await tasks.commands.removeRecurrence({ taskId }, tx);
          const updated = unwrapResult(result);

          return toTaskDto(updated);
        },
      });
    },
  );
}
