import { z } from "zod";

import {
  documentPageQuerySchema,
  documentSummaryDtoFactory,
  documentSummaryDtoSchema,
} from "@api/http/documents/contract/shared";
import { successEnvelopeSchema } from "@api/http/envelope";

export const listPagesQuerySchema = documentPageQuerySchema.extend({
  /** Id di uno Space, oppure `inbox` per le pagine senza Space. */
  spaceId: z.union([z.literal("inbox"), z.uuid()]).optional(),
});

export const pageListResponseSchema = successEnvelopeSchema(
  z.object({
    items: z.array(documentSummaryDtoSchema),
    nextCursor: z.string().nullable(),
  }),
);

export const pageListResponseExample = pageListResponseSchema.parse({
  ok: true,
  data: {
    items: [
      documentSummaryDtoFactory(),
      documentSummaryDtoFactory({
        id: "0199a4c2-7a10-7000-8000-000000000603",
        title: "Idee sparse",
        spaceId: null,
        updatedAt: "2026-12-15T18:30:00.000Z",
      }),
    ],
    nextCursor: null,
  },
});
