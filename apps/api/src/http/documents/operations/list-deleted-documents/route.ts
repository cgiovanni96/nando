import type { DocumentModule } from "@nando/capability-knowledge";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { documentPageQuerySchema } from "@api/http/documents/contract/shared";
import { toDeletedDocumentDto } from "@api/http/documents/mapper";
import { jsonResponse } from "@api/http/openapi";
import { queryErrorResponses, validateQuery } from "@api/http/route-support";
import type { ApiEnv } from "@api/http/types";
import { deletedDocumentListResponseExample, deletedDocumentListResponseSchema } from "./contract";

const path = "/api/documents/deleted";

export function createListDeletedDocumentsRoute(documents: DocumentModule) {
  return new Hono<ApiEnv>().get(
    path,
    describeRoute({
      tags: ["documents"],
      summary: "Elenca i documenti nel cestino",
      description:
        "Query senza effetti: restituisce pagine e note cancellate, dalla cancellazione più " +
        "recente. `restorableUntil` dice fino a quando si ripristinano. `ownerHasActiveNote` " +
        "vale `true` per una nota il cui owner ne ha già una nuova: non si può ripristinare. La " +
        "paginazione usa `cursor` e `limit` (default 50, massimo 100).",
      responses: {
        200: jsonResponse(
          "Elenco paginato dei documenti cancellati.",
          deletedDocumentListResponseSchema,
          deletedDocumentListResponseExample,
        ),
        ...queryErrorResponses,
      },
    }),
    validateQuery(path, documentPageQuerySchema),
    async (c) => {
      const { cursor, limit } = c.req.valid("query");
      const result = await documents.queries.listDeleted({ cursor: cursor ?? null, limit });

      return c.json(
        deletedDocumentListResponseSchema.parse({
          ok: true,
          data: { items: result.items.map(toDeletedDocumentDto), nextCursor: result.nextCursor },
        }),
        200,
      );
    },
  );
}
