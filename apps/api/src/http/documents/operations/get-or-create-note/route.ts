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
  getOrCreateNoteRequestExample,
  getOrCreateNoteRequestSchema,
  noteResponseExample,
} from "./contract";

const path = "/api/documents/note";

export function createGetOrCreateNoteRoute(deps: ApiDeps, documents: DocumentModule) {
  return new Hono<ApiEnv>().post(
    path,
    describeRoute({
      tags: ["documents"],
      summary: "Apre la nota di un Task o di uno Space",
      description:
        "Comando idempotente per owner: restituisce la nota attiva di `ownerType` e `ownerId`, o " +
        "ne crea una vuota. Una nota nel cestino non conta: ne nasce una nuova, e finché questa " +
        "è attiva quella vecchia non si può ripristinare. La risposta non porta il contenuto: si " +
        "legge con `GET /api/documents/{docId}`. Un owner inesistente o nel cestino restituisce " +
        "404. Creare una nota in uno Space archiviato restituisce 422; aprirne una esistente no.",
      requestBody: jsonRequestBody(getOrCreateNoteRequestSchema, getOrCreateNoteRequestExample),
      responses: {
        200: jsonResponse(
          "Nota esistente, appena creata o replay dello stesso comando.",
          documentSummaryResponseSchema,
          noteResponseExample,
        ),
        ...commandErrorResponses,
        404: notFoundResponse("Task o Space proprietario inesistente."),
        422: domainRuleViolationResponse("Space archiviato in sola lettura."),
      },
    }),
    validateJson(path, getOrCreateNoteRequestSchema),
    async (c) => {
      const { commandId, ownerType, ownerId } = c.req.valid("json");

      return commandResponse(c, deps, {
        commandName: "document.getOrCreateNote",
        commandId,
        payload: { ownerType, ownerId },
        responseSchema: documentSummaryResponseSchema,
        execute: async (tx) => {
          const result = await documents.commands.getOrCreateNote({ ownerType, ownerId }, tx);
          const note = unwrapResult(result);

          return toDocumentSummaryDto(note);
        },
      });
    },
  );
}
