import type { DocumentModule } from "@nando/capability-knowledge";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { toDocumentSummaryDto } from "@api/http/documents/mapper";
import { jsonResponse } from "@api/http/openapi";
import { queryErrorResponses, validateQuery } from "@api/http/route-support";
import type { ApiEnv } from "@api/http/types";
import { listPagesQuerySchema, pageListResponseExample, pageListResponseSchema } from "./contract";

const path = "/api/documents";

export function createListPagesRoute(documents: DocumentModule) {
  return new Hono<ApiEnv>().get(
    path,
    describeRoute({
      tags: ["documents"],
      summary: "Elenca le pagine",
      description:
        "Query senza effetti: restituisce le pagine attive, senza contenuto, dalla modifica più " +
        "recente. `spaceId` filtra per uno Space o, col valore `inbox`, per le pagine senza " +
        "Space; assente, le restituisce tutte. Le note non compaiono mai e i documenti " +
        "cancellati stanno in `GET /api/documents/deleted`. La paginazione usa `cursor` e " +
        "`limit` (default 50, massimo 100).",
      responses: {
        200: jsonResponse(
          "Elenco paginato delle pagine.",
          pageListResponseSchema,
          pageListResponseExample,
        ),
        ...queryErrorResponses,
      },
    }),
    validateQuery(path, listPagesQuerySchema),
    async (c) => {
      const { spaceId, cursor, limit } = c.req.valid("query");
      const result = await documents.queries.listPages({
        cursor: cursor ?? null,
        limit,
        ...(spaceId ? { spaceId: spaceId === "inbox" ? null : spaceId } : {}),
      });

      return c.json(
        pageListResponseSchema.parse({
          ok: true,
          data: { items: result.items.map(toDocumentSummaryDto), nextCursor: result.nextCursor },
        }),
        200,
      );
    },
  );
}
