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
import { restoredDocumentResponseExample } from "./contract";

const path = "/api/documents/:docId/restore";

export function createRestoreDocumentRoute(deps: ApiDeps, documents: DocumentModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["documents"],
      summary: "Ripristina un documento cancellato",
      description:
        "Comando idempotente: azzera `deletedAt`, se il documento è dentro la finestra di grazia di " +
        "7 giorni. Un documento attivo è un no-op. Restituiscono 422 la finestra scaduta, uno " +
        "Space archiviato e una nota il cui owner ne ha già una nuova: owner e nota restano uno a " +
        "uno.",
      requestBody: jsonRequestBody(documentCommandRequestSchema, documentCommandRequestExample),
      responses: {
        200: jsonResponse(
          "Documento ripristinato o replay dello stesso comando.",
          documentSummaryResponseSchema,
          restoredDocumentResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Documento inesistente."),
        422: domainRuleViolationResponse(
          "Finestra scaduta, owner con una nota nuova o Space archiviato.",
        ),
      },
    }),
    validateParam(path, documentIdParamsSchema),
    validateJson(path, documentCommandRequestSchema),
    async (c) => {
      const { docId } = c.req.valid("param");
      const { commandId } = c.req.valid("json");

      return commandResponse(c, deps, {
        commandName: "document.restore",
        commandId,
        payload: { docId },
        responseSchema: documentSummaryResponseSchema,
        execute: async (tx) => {
          const result = await documents.commands.restore({ docId }, tx);
          const restored = unwrapResult(result);

          return toDocumentSummaryDto(restored);
        },
      });
    },
  );
}
