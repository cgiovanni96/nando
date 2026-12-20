import {
  documentSummaryDtoFactory,
  documentSummaryResponseSchema,
} from "@api/http/documents/contract/shared";

/** Documento ripristinato: `deletedAt` e `restorableUntil` tornano null. */
export const restoredDocumentResponseExample = documentSummaryResponseSchema.parse({
  ok: true,
  data: documentSummaryDtoFactory({ version: 3, updatedAt: "2026-12-17T09:00:00.000Z" }),
});
