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
import { taskIdParamsSchema } from "@api/http/tasks/contract/shared";
import { toTaskDto } from "@api/http/tasks/mapper";
import {
  skipEarlierRequestExample,
  skipEarlierRequestSchema,
  skipEarlierResponseExample,
  skipEarlierResponseSchema,
} from "./contract";

const path = "/api/tasks/:taskId/skip-earlier";

export function createSkipEarlierRoute(deps: ApiDeps, tasks: TaskModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["tasks"],
      summary: "Salta le occorrenze precedenti di una serie",
      description:
        "Comando idempotente «Salta le precedenti» (ADR-0029). `occurrenceId` indica " +
        "un'occorrenza in ritardo: tutte le occorrenze `open` della stessa serie, anche dei " +
        "Task nati da uno split, con scadenza precedente passano a `skipped`, una per una e " +
        "ciascuna con il suo evento, come uno skip singolo. Le `in_progress` e l'occorrenza " +
        "indicata non cambiano. `skippedCount` dice quante sono state saltate; senza " +
        "precedenti vale 0 e nulla cambia. Un'occorrenza non in ritardo o senza Schedule " +
        "restituisce 422; un task assente, cancellato o un'occorrenza di un altro task " +
        "restituisce 404.",
      requestBody: jsonRequestBody(skipEarlierRequestSchema, skipEarlierRequestExample),
      responses: {
        200: jsonResponse(
          "Occorrenze precedenti saltate o replay dello stesso comando.",
          skipEarlierResponseSchema,
          skipEarlierResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Task o occorrenza assente, oppure task cancellato."),
        422: domainRuleViolationResponse("L'occorrenza non è in ritardo."),
      },
    }),
    validateParam(path, taskIdParamsSchema),
    validateJson(path, skipEarlierRequestSchema),
    async (c) => {
      const { taskId } = c.req.valid("param");
      const payload = c.req.valid("json");

      return commandResponse(c, deps, {
        commandName: "task.skipEarlier",
        commandId: payload.commandId,
        payload: { taskId, occurrenceId: payload.occurrenceId },
        responseSchema: skipEarlierResponseSchema,
        execute: async (tx) => {
          const result = await tasks.commands.skipEarlier(
            { taskId, occurrenceId: payload.occurrenceId },
            tx,
          );
          const skipped = unwrapResult(result);

          return { task: toTaskDto(skipped.task), skippedCount: skipped.skippedCount };
        },
      });
    },
  );
}
