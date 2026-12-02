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
  setRecurrenceRequestExample,
  setRecurrenceRequestSchema,
  setRecurrenceResponseExample,
} from "./contract";

const path = "/api/tasks/:taskId/set-recurrence";

export function createSetRecurrenceRoute(deps: ApiDeps, tasks: TaskModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["tasks"],
      summary: "Trasforma un task in serie",
      description:
        "Comando idempotente: aggiunge una Recurrence rule a un task una tantum. Serve un " +
        "task senza regola con una sola occorrenza provvista di Schedule: quell'occorrenza " +
        "diventa la prima della serie, qualunque sia il suo stato, e le altre dentro i 30 " +
        "giorni successivi vengono create come `open`. Una regola non valida o un'occorrenza " +
        "senza Schedule restituisce 400 `validation_error`; un task che ha già una regola " +
        "restituisce 422, perché cambiare la regola spetta alla modifica della serie.",
      requestBody: jsonRequestBody(setRecurrenceRequestSchema, setRecurrenceRequestExample),
      responses: {
        200: jsonResponse(
          "Task diventato serie o replay dello stesso comando.",
          taskResponseSchema,
          setRecurrenceResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Task assente o cancellato."),
        422: domainRuleViolationResponse("Il task è già una serie."),
      },
    }),
    validateParam(path, taskIdParamsSchema),
    validateJson(path, setRecurrenceRequestSchema),
    async (c) => {
      const { taskId } = c.req.valid("param");
      const payload = c.req.valid("json");

      return commandResponse(c, deps, {
        commandName: "task.setRecurrence",
        commandId: payload.commandId,
        payload: { taskId, recurrenceRule: payload.recurrenceRule },
        responseSchema: taskResponseSchema,
        execute: async (tx) => {
          const result = await tasks.commands.setRecurrence(
            { taskId, recurrenceRule: payload.recurrenceRule },
            tx,
          );
          const updated = unwrapResult(result);

          return toTaskDto(updated);
        },
      });
    },
  );
}
