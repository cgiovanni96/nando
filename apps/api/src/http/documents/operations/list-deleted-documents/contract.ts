import { z } from "zod";

import {
  documentSummaryDtoFactory,
  documentSummaryDtoSchema,
  noteSummaryDtoFactory,
} from "@api/http/documents/contract/shared";
import { successEnvelopeSchema } from "@api/http/envelope";

export const deletedDocumentDtoSchema = documentSummaryDtoSchema.extend({
  /** Nota il cui owner ne ha già una nuova: il ripristino risponde 422. */
  ownerHasActiveNote: z.boolean(),
});

export const deletedDocumentListResponseSchema = successEnvelopeSchema(
  z.object({
    items: z.array(deletedDocumentDtoSchema),
    nextCursor: z.string().nullable(),
  }),
);

export type DeletedDocumentDto = z.infer<typeof deletedDocumentDtoSchema>;

const deletion = {
  version: 2,
  updatedAt: "2026-12-16T10:00:00.000Z",
  deletedAt: "2026-12-16T10:00:00.000Z",
  restorableUntil: "2026-12-23T10:00:00.000Z",
};

export const deletedDocumentListResponseExample = deletedDocumentListResponseSchema.parse({
  ok: true,
  data: {
    items: [
      { ...documentSummaryDtoFactory(deletion), ownerHasActiveNote: false },
      { ...noteSummaryDtoFactory(deletion), ownerHasActiveNote: true },
    ],
    nextCursor: null,
  },
});
