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
import {
  occurrenceQuerySchema,
  taskIdParamsSchema,
  taskResponseSchema,
} from "@api/http/tasks/contract/shared";
import { toTaskDto } from "@api/http/tasks/mapper";
import { getTaskResponseExample } from "./contract";

const path = "/api/tasks/:taskId";

export function createGetTaskRoute(tasks: TaskModule) {
  return new Hono<ApiEnv>().get(
    path,
    describeRoute({
      tags: ["tasks"],
      summary: "Legge un task",
      description:
        "Query senza effetti: restituisce un task con stato e scadenza della sua occorrenza. " +
        "Un task cancellato resta leggibile dentro la finestra di grazia, con `deletedAt` e " +
        "`restorableUntil` valorizzati: la deletion lo nasconde dalle liste, non dai dati. " +
        "`occurrenceId` sceglie l'occorrenza: senza, la prima aperta e, se non ce n'è, la più " +
        "recente. Un'occorrenza che non appartiene al task restituisce 404 `not_found`, come " +
        "un task mai esistito.",
      responses: {
        200: jsonResponse("Task trovato.", taskResponseSchema, getTaskResponseExample),
        ...queryErrorResponses,
        404: notFoundResponse("Task o occorrenza inesistente."),
      },
    }),
    validateParam(path, taskIdParamsSchema),
    validateQuery(path, occurrenceQuerySchema),
    async (c) => {
      const { taskId } = c.req.valid("param");
      const query = c.req.valid("query");
      const task = await tasks.queries.get(taskId, query.occurrenceId);

      if (!task) {
        throw new HttpError(404, "not_found", "Task non trovato.");
      }

      return c.json(taskResponseSchema.parse({ ok: true, data: toTaskDto(task) }), 200);
    },
  );
}
