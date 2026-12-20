import type { DocumentModule } from "@nando/capability-knowledge";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import {
  documentCommandRequestExample,
  documentCommandRequestSchema,
  documentIdParamsSchema,
  documentSummaryResponseSchema,
} from "@api/http/documents/contract/shared";
import { toDocumentSummaryDto } from "@api/http/documents/mapper";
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
import { deletedDocumentResponseExample } from "./contract";

const path = "/api/documents/:docId/delete";

export function createDeleteDocumentRoute(deps: ApiDeps, documents: DocumentModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["documents"],
      summary: "Cancella un documento con grazia",
      description:
        "Comando idempotente: scrive `deletedAt` e sposta la pagina o la nota nel cestino, senza " +
        "eliminare righe. Il documento resta leggibile per id e ripristinabile entro 7 giorni; uno " +
        "già cancellato restituisce lo stesso risultato. Uno Space archiviato restituisce 422.",
      requestBody: jsonRequestBody(documentCommandRequestSchema, documentCommandRequestExample),
      responses: {
        200: jsonResponse(
          "Documento cancellato o replay dello stesso comando.",
          documentSummaryResponseSchema,
          deletedDocumentResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Documento inesistente."),
        422: domainRuleViolationResponse("Space archiviato in sola lettura."),
      },
    }),
    validateParam(path, documentIdParamsSchema),
    validateJson(path, documentCommandRequestSchema),
    async (c) => {
      const { docId } = c.req.valid("param");
      const { commandId } = c.req.valid("json");

      return commandResponse(c, deps, {
        commandName: "document.delete",
        commandId,
        payload: { docId },
        responseSchema: documentSummaryResponseSchema,
        execute: async (tx) => {
          const result = await documents.commands.delete({ docId }, tx);
          const deleted = unwrapResult(result);

          return toDocumentSummaryDto(deleted);
        },
      });
    },
  );
}
