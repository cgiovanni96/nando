export {
  DOCUMENT_KINDS,
  DOCUMENT_TITLE_MAX_LENGTH,
  NOTE_OWNER_TYPES,
  type DeletedDocument,
  type Document,
  type DocumentKind,
  type DocumentSummary,
  type NoteOwner,
  type NoteOwnerType,
  type Sensitivity,
} from "./document/domain";
export {
  createDocumentModule,
  type DocumentModule,
  type DocumentModuleDeps,
} from "./document/module";
export type { DocumentSpacePort, DocumentTaskPort } from "./document/ports";
export { doc, type DocumentRow } from "./document/schema";

export const KNOWLEDGE_CAPABILITY = "knowledge" as const;
