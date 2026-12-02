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
  rescheduledTaskResponseExample,
  rescheduleTaskRequestExample,
  rescheduleTaskRequestSchema,
} from "./contract";

const path = "/api/tasks/:taskId/reschedule";

export function createRescheduleTaskRoute(deps: ApiDeps, tasks: TaskModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["tasks"],
      summary: "Cambia Schedule o regola di una serie con uno scope",
      description:
        "Comando idempotente con controllo di `version`: cambia lo Schedule dell'occorrenza " +
        "`occurrenceId` e, se serve, la regola, secondo `scope`. " +
        "`occurrence` («Solo questa») cambia solo quell'occorrenza, che diventa un'Exception e " +
        "la regola non sovrascrive più; una regola diversa restituisce 422. " +
        "`series` («Tutta la serie») ridefinisce la serie: rigenera solo le occorrenze future " +
        "non toccate, che si aggiornano, si creano o si rimuovono; passate, toccate ed Exception " +
        "restano. Su una serie settimanale con più giorni, spostare un'occorrenza a un altro " +
        "giorno sostituisce solo il suo giorno; per le altre frequenze si sposta l'ancora. " +
        "`following` («Questa e le future») divide la serie: la regola del task termina il " +
        "giorno prima dell'occorrenza, le sue occorrenze non toccate da lì in poi si rimuovono e " +
        "un task nuovo con lo stesso `seriesId` riparte dallo Schedule indicato; la risposta è " +
        "il task nuovo. Sulla prima occorrenza della serie `following` restituisce 422. " +
        "`recurrenceRule` null tiene la regola corrente; uno split con `COUNT` passa al task " +
        "nuovo le occorrenze che restavano. Su un task una tantum, su una serie cancellata " +
        "(tranne `occurrence`) o con uno Space archiviato il comando restituisce 422. " +
        "Un `expectedVersion` superato restituisce 409 `version_conflict`.",
      requestBody: jsonRequestBody(rescheduleTaskRequestSchema, rescheduleTaskRequestExample),
      responses: {
        200: jsonResponse(
          "Task modificato, task nuovo dello split o replay dello stesso comando.",
          taskResponseSchema,
          rescheduledTaskResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Task o occorrenza non trovati."),
        409: versionConflictResponse(),
        422: domainRuleViolationResponse(
          "Task non ricorrente, serie cancellata, split sulla prima occorrenza, regola con " +
            "«Solo questa» o Space archiviato.",
        ),
      },
    }),
    validateParam(path, taskIdParamsSchema),
    validateJson(path, rescheduleTaskRequestSchema),
    async (c) => {
      const { taskId } = c.req.valid("param");
      const payload = c.req.valid("json");
      const input = {
        taskId,
        occurrenceId: payload.occurrenceId,
        expectedVersion: payload.expectedVersion,
        scope: payload.scope,
        schedule: payload.schedule,
        recurrenceRule: payload.recurrenceRule,
      };

      return commandResponse(c, deps, {
        commandName: "task.reschedule",
        commandId: payload.commandId,
        payload: input,
        responseSchema: taskResponseSchema,
        execute: async (tx) => {
          const result = await tasks.commands.reschedule(input, tx);
          const rescheduled = unwrapResult(result);

          return toTaskDto(rescheduled);
        },
      });
    },
  );
}
