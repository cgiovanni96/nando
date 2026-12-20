// Entry `@nando/capability-knowledge/document-schema`: lo schema del documento
// condiviso tra l'editor di `apps/web` e la validazione di `apps/api`. Non
// importa database né moduli di dominio, quindi può entrare nel bundle client.

export {
  BLOCK_NODE_TYPES,
  HEADING_LEVELS,
  IMAGE_WIDTHS,
  isAllowedLink,
  type ImageWidth,
} from "./attributes";
export { assignBlockIds } from "./block-id";
export {
  emptyDocumentContent,
  parseDocumentContent,
  readDocumentContent,
  withBlockIds,
  type ContentIssue,
  type DocumentContent,
  type DocumentMarkJson,
  type DocumentNodeJson,
  type ReadDocumentContent,
} from "./content";
export { DOCUMENT_SCHEMA_VERSION, documentExtensions, documentSchema } from "./extensions";
export { BlockId, Callout, ImageAttachment, Toggle } from "./nodes";
export { SAMPLE_ATTACHMENT_ID, sampleDocumentContent } from "./sample";
