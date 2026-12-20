import { eq } from "drizzle-orm";

import type { DocumentSummary } from "./domain";
import type { DocumentCommandDb } from "./ports";
import { doc, type DocumentRow } from "./schema";

/** Colonne di `DocumentSummary`: il contenuto si legge solo quando serve. */
export const documentSummaryColumns = {
  id: doc.id,
  kind: doc.kind,
  title: doc.title,
  spaceId: doc.spaceId,
  ownerType: doc.ownerType,
  ownerId: doc.ownerId,
  version: doc.version,
  createdAt: doc.createdAt,
  updatedAt: doc.updatedAt,
  deletedAt: doc.deletedAt,
};

/** Legge la riga per id, anche se il documento è nel cestino. */
export async function findDocumentRow(
  conn: DocumentCommandDb,
  docId: string,
): Promise<DocumentRow | null> {
  const [row] = await conn.select().from(doc).where(eq(doc.id, docId)).limit(1);
  return row ?? null;
}

export function toDocumentSummary(row: DocumentRow): DocumentSummary {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    spaceId: row.spaceId,
    ownerType: row.ownerType,
    ownerId: row.ownerId,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  };
}
