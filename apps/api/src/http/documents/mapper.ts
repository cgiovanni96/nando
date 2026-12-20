// Mapping dominio -> DTO del gruppo Document: nessun `Date` attraversa il wire.

import type { DeletedDocument, Document, DocumentSummary } from "@nando/capability-knowledge";
import { restorableUntil } from "@nando/core";

import type { DocumentSummaryDto } from "./contract/shared";
import type { DocumentDto } from "./operations/get-document/contract";
import type { DeletedDocumentDto } from "./operations/list-deleted-documents/contract";

export function toDocumentSummaryDto(document: DocumentSummary): DocumentSummaryDto {
  return {
    id: document.id,
    kind: document.kind,
    title: document.title,
    spaceId: document.spaceId,
    ownerType: document.ownerType,
    ownerId: document.ownerId,
    version: document.version,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
    deletedAt: document.deletedAt?.toISOString() ?? null,
    restorableUntil: document.deletedAt ? restorableUntil(document.deletedAt).toISOString() : null,
  };
}

export function toDocumentDto(document: Document): DocumentDto {
  return {
    ...toDocumentSummaryDto(document),
    content: document.content,
    schemaVersion: document.schemaVersion,
    droppedNodes: document.droppedNodes,
  };
}

export function toDeletedDocumentDto(document: DeletedDocument): DeletedDocumentDto {
  return {
    ...toDocumentSummaryDto(document),
    ownerHasActiveNote: document.ownerHasActiveNote,
  };
}
