import type { DocumentModule } from "@nando/capability-knowledge";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import {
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
  versionConflictResponse,
} from "@api/http/route-support";
import type { ApiDeps, ApiEnv } from "@api/http/types";
import {
  savedDocumentResponseExample,
  saveDocumentRequestExample,
  saveDocumentRequestSchema,
} from "./contract";

const path = "/api/documents/:docId/save";

export function createSaveDocumentRoute(deps: ApiDeps, documents: DocumentModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["documents"],
      summary: "Salva un documento",
      description:
        "Comando idempotente: sostituisce titolo, Space e contenuto insieme. Cambiare `spaceId` " +
        "sposta la pagina; `null` la riporta in Inbox. Un `expectedVersion` superato restituisce " +
        "409 `version_conflict` con la versione corrente in `details` e non scrive nulla; lo " +
        "stesso status vale per un `commandId` riusato con un payload diverso. Il contenuto si " +
        "valida con lo schema dell'editor: un nodo o un attributo sconosciuto, o un blocco senza " +
        "un `blockId` UUIDv7 unico, restituiscono 400 con i punti sbagliati in `details.issues`. " +
        "Un documento nel cestino restituisce 404. Restituiscono 422 uno Space archiviato, uno " +
        "`spaceId` su una nota e un documento con `droppedNodes`, che è in sola lettura. La " +
        "risposta porta la nuova `version`, non il contenuto.",
      requestBody: jsonRequestBody(saveDocumentRequestSchema, saveDocumentRequestExample),
      responses: {
        200: jsonResponse(
          "Documento salvato o replay dello stesso comando.",
          documentSummaryResponseSchema,
          savedDocumentResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Documento o Space non trovato."),
        409: versionConflictResponse(),
        422: domainRuleViolationResponse("Documento o Space in sola lettura."),
      },
    }),
    validateParam(path, documentIdParamsSchema),
    validateJson(path, saveDocumentRequestSchema),
    async (c) => {
      const { docId } = c.req.valid("param");
      const { commandId, ...fields } = c.req.valid("json");
      const payload = { docId, ...fields };

      return commandResponse(c, deps, {
        commandName: "document.save",
        commandId,
        payload,
        responseSchema: documentSummaryResponseSchema,
        execute: async (tx) => {
          const result = await documents.commands.save(payload, tx);
          const saved = unwrapResult(result);

          return toDocumentSummaryDto(saved);
        },
      });
    },
  );
}
