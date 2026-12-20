// Superficie pubblica del contratto del gruppo Document.
//
// I contract delle operazioni importano `./shared`, mai questo barrel, così
// non si creano cicli. Test, esempi e strumenti importano da qui.

export {
  documentCommandRequestExample,
  documentCommandRequestFactory,
  documentCommandRequestSchema,
  documentContentExample,
  documentContentSchema,
  documentIdParamsSchema,
  documentSummaryDtoFactory,
  documentSummaryDtoSchema,
  documentSummaryResponseSchema,
  documentTitleSchema,
  noteSummaryDtoFactory,
  type DocumentCommandRequest,
  type DocumentSummaryDto,
} from "./shared";
export {
  createdPageResponseExample,
  createPageRequestExample,
  createPageRequestFactory,
  createPageRequestSchema,
  type CreatePageRequest,
} from "@api/http/documents/operations/create-page/contract";
export {
  getOrCreateNoteRequestExample,
  getOrCreateNoteRequestFactory,
  getOrCreateNoteRequestSchema,
  noteResponseExample,
  type GetOrCreateNoteRequest,
} from "@api/http/documents/operations/get-or-create-note/contract";
export {
  documentDtoSchema,
  documentResponseExample,
  documentResponseSchema,
  type DocumentDto,
} from "@api/http/documents/operations/get-document/contract";
export {
  listPagesQuerySchema,
  pageListResponseExample,
  pageListResponseSchema,
} from "@api/http/documents/operations/list-pages/contract";
export {
  deletedDocumentDtoSchema,
  deletedDocumentListResponseExample,
  deletedDocumentListResponseSchema,
  type DeletedDocumentDto,
} from "@api/http/documents/operations/list-deleted-documents/contract";
export {
  savedDocumentResponseExample,
  saveDocumentRequestExample,
  saveDocumentRequestFactory,
  saveDocumentRequestSchema,
  type SaveDocumentRequest,
} from "@api/http/documents/operations/save-document/contract";
export { deletedDocumentResponseExample } from "@api/http/documents/operations/delete-document/contract";
export { restoredDocumentResponseExample } from "@api/http/documents/operations/restore-document/contract";
