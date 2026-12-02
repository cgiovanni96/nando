import type { TaskModule } from "@nando/core";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { HttpError } from "@api/http/errors";
import { jsonResponse } from "@api/http/openapi";
import {
  notFoundResponse,
  queryErrorResponses,
  validateParam,
  validateQuery,
} from "@api/http/route-support";
import type { ApiEnv } from "@api/http/types";
import { occurrenceQuerySchema, taskIdParamsSchema } from "@api/http/tasks/contract/shared";
import { toTaskHistoryDto } from "@api/http/tasks/mapper";
import { taskHistoryResponseExample, taskHistoryResponseSchema } from "./contract";

const path = "/api/tasks/:taskId/history";

export function createTaskHistoryRoute(tasks: TaskModule) {
  return new Hono<ApiEnv>().get(
    path,
    describeRoute({
      tags: ["tasks"],
      summary: "Storico di un task",
      description:
        "Query senza effetti: completamenti, riaperture e chiusura per skip o cancel " +
        "dell'occorrenza, dal più recente. Le riaperture sono rettifiche: il completamento " +
        "annullato resta nell'elenco. `occurrenceId` sceglie l'occorrenza: senza, la prima " +
        "aperta e, se non ce n'è, la più recente. Un task o un'occorrenza inesistente " +
        "restituisce 404 `not_found`.",
      responses: {
        200: jsonResponse(
          "Storico del task.",
          taskHistoryResponseSchema,
          taskHistoryResponseExample,
        ),
        ...queryErrorResponses,
        404: notFoundResponse("Task o occorrenza inesistente."),
      },
    }),
    validateParam(path, taskIdParamsSchema),
    validateQuery(path, occurrenceQuerySchema),
    async (c) => {
      const { taskId } = c.req.valid("param");
      const query = c.req.valid("query");
      const history = await tasks.queries.history(taskId, query.occurrenceId);

      if (!history) {
        throw new HttpError(404, "not_found", "Task non trovato.");
      }

      return c.json(
        taskHistoryResponseSchema.parse({
          ok: true,
          data: { items: history.map(toTaskHistoryDto) },
        }),
        200,
      );
    },
  );
}
