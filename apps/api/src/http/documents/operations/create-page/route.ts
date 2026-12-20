import type { DocumentModule } from "@nando/capability-knowledge";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { documentSummaryResponseSchema } from "@api/http/documents/contract/shared";
import { toDocumentSummaryDto } from "@api/http/documents/mapper";
import { unwrapResult } from "@api/http/errors";
import { jsonRequestBody, jsonResponse } from "@api/http/openapi";
import {
  commandErrorResponses,
  commandResponse,
  domainRuleViolationResponse,
  notFoundResponse,
  validateJson,
} from "@api/http/route-support";
import type { ApiDeps, ApiEnv } from "@api/http/types";
import {
  createdPageResponseExample,
  createPageRequestExample,
  createPageRequestSchema,
} from "./contract";

const path = "/api/documents";

export function createCreatePageRoute(deps: ApiDeps, documents: DocumentModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["documents"],
      summary: "Crea una pagina",
      description:
        "Comando idempotente: crea una pagina con un paragrafo vuoto nello Space indicato, o in " +
        "Inbox con `spaceId` null. Il titolo può essere vuoto. La risposta non porta il " +
        "contenuto: si legge con `GET /api/documents/{docId}`. Uno Space inesistente restituisce " +
        "404, uno archiviato 422.",
      requestBody: jsonRequestBody(createPageRequestSchema, createPageRequestExample),
      responses: {
        200: jsonResponse(
          "Pagina creata o replay dello stesso comando.",
          documentSummaryResponseSchema,
          createdPageResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Space inesistente."),
        422: domainRuleViolationResponse("Space archiviato in sola lettura."),
      },
    }),
    validateJson(path, createPageRequestSchema),
    async (c) => {
      const { commandId, title, spaceId } = c.req.valid("json");

      return commandResponse(c, deps, {
        commandName: "document.createPage",
        commandId,
        payload: { title, spaceId },
        responseSchema: documentSummaryResponseSchema,
        execute: async (tx) => {
          const result = await documents.commands.createPage({ title, spaceId }, tx);
          const created = unwrapResult(result);

          return toDocumentSummaryDto(created);
        },
      });
    },
  );
}
