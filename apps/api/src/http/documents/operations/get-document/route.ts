import type { DocumentModule } from "@nando/capability-knowledge";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { documentIdParamsSchema } from "@api/http/documents/contract/shared";
import { toDocumentDto } from "@api/http/documents/mapper";
import { HttpError } from "@api/http/errors";
import { jsonResponse } from "@api/http/openapi";
import { notFoundResponse, queryErrorResponses, validateParam } from "@api/http/route-support";
import type { ApiEnv } from "@api/http/types";
import { documentResponseExample, documentResponseSchema } from "./contract";

const path = "/api/documents/:docId";

export function createGetDocumentRoute(documents: DocumentModule) {
  return new Hono<ApiEnv>().get(
    path,
    describeRoute({
      tags: ["documents"],
      summary: "Legge un documento",
      description:
        "Query senza effetti: restituisce una pagina o una nota col suo contenuto ProseMirror e " +
        "la `version` da rimandare al salvataggio. Un documento nel cestino resta leggibile, con " +
        "`deletedAt` e `restorableUntil`. Se il contenuto salvato ha nodi, mark o attributi che " +
        "lo schema non conosce, `content` non li contiene e `droppedNodes` li elenca: il dato " +
        "salvato resta intatto e il documento è in sola lettura.",
      responses: {
        200: jsonResponse("Documento trovato.", documentResponseSchema, documentResponseExample),
        ...queryErrorResponses,
        404: notFoundResponse("Documento inesistente."),
      },
    }),
    validateParam(path, documentIdParamsSchema),
    async (c) => {
      const { docId } = c.req.valid("param");
      const document = await documents.queries.get(docId);

      if (!document) {
        throw new HttpError(404, "not_found", "Documento non trovato.");
      }

      const { droppedNodes, schemaVersion } = document;

      if (droppedNodes.length > 0) {
        c.get("logger").warn(
          { docId, schemaVersion, droppedNodes },
          "document content has unknown nodes",
        );
      }

      return c.json(documentResponseSchema.parse({ ok: true, data: toDocumentDto(document) }), 200);
    },
  );
}
