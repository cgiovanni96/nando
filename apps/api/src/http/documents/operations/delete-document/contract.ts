import {
  documentSummaryDtoFactory,
  documentSummaryResponseSchema,
} from "@api/http/documents/contract/shared";

/** Documento appena cancellato: la finestra di grazia scade 7 giorni dopo. */
export const deletedDocumentResponseExample = documentSummaryResponseSchema.parse({
  ok: true,
  data: documentSummaryDtoFactory({
    version: 2,
    updatedAt: "2026-12-16T10:00:00.000Z",
    deletedAt: "2026-12-16T10:00:00.000Z",
    restorableUntil: "2026-12-23T10:00:00.000Z",
  }),
});
