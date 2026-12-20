import { restorableUntil } from "@nando/core";
import type { DomainError } from "@nando/kernel";

import type { DocumentContent } from "../document-schema";

export const DOCUMENT_KINDS = ["page", "note"] as const;
export const NOTE_OWNER_TYPES = ["task", "space"] as const;
export const DOCUMENT_TITLE_MAX_LENGTH = 200;

export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export type NoteOwnerType = (typeof NOTE_OWNER_TYPES)[number];

/** Classificazione di ADR-0008. In M4a resta il default, senza UI. */
export type Sensitivity = "personal" | "sensitive" | "restricted";

export type NoteOwner = { ownerType: NoteOwnerType; ownerId: string };

/** Un documento senza il suo contenuto: quello che serve a elenchi e comandi. */
export type DocumentSummary = {
  id: string;
  kind: DocumentKind;
  title: string;
  /** Space della pagina; `null` per l'Inbox e per ogni nota. */
  spaceId: string | null;
  ownerType: NoteOwnerType | null;
  ownerId: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
};

export type Document = DocumentSummary & {
  content: DocumentContent;
  schemaVersion: number;
  /** Parti salvate che lo schema non conosce: il documento è in sola lettura. */
  droppedNodes: string[];
};

export type DeletedDocument = DocumentSummary & {
  /** Nota il cui owner ha già una nota attiva: il ripristino è rifiutato. */
  ownerHasActiveNote: boolean;
};

export function normalizeDocumentTitle(title: string): string {
  return title.trim();
}

/** Il titolo può essere vuoto: un documento nasce prima di averne uno. */
export function documentTitleViolation(title: string): DomainError | null {
  if (normalizeDocumentTitle(title).length <= DOCUMENT_TITLE_MAX_LENGTH) return null;

  return {
    code: "validation_error",
    message: `Il titolo del documento non può superare ${DOCUMENT_TITLE_MAX_LENGTH} caratteri.`,
  };
}

/** Stessa finestra di grazia dei task (ADR-0030). */
export function documentRestoreViolation(deletedAt: Date, now: Date): DomainError | null {
  const deadline = restorableUntil(deletedAt);
  if (now.getTime() <= deadline.getTime()) return null;

  return {
    code: "domain_rule_violation",
    message: "La finestra di grazia è scaduta: il documento non è più ripristinabile.",
    details: { restorableUntil: deadline.toISOString() },
  };
}
