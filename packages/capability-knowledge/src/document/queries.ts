import { clampLimit, decodeCursor, encodeCursor, isUuid } from "@nando/core";
import { and, asc, desc, eq, gt, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { alias, type PgColumn } from "drizzle-orm/pg-core";

import { readDocumentContent } from "../document-schema";
import type { DeletedDocument, Document, DocumentSummary } from "./domain";
import { documentSummaryColumns, findDocumentRow, toDocumentSummary } from "./mapper";
import type { DocumentDatabase } from "./ports";
import { doc } from "./schema";

export type DocumentQueryDeps = {
  db: DocumentDatabase;
  ids: () => string;
};

export type PageFilter = { cursor?: string | null; limit?: number };

export type ListPagesFilter = PageFilter & {
  /** `null` filtra l'Inbox; `undefined` non filtra. */
  spaceId?: string | null;
};

type Page<T> = { items: T[]; nextCursor: string | null };

/** Riprende dopo il cursore in un elenco per istante decrescente, poi id. */
function afterCursor(column: PgColumn, cursor: string | null | undefined): SQL | undefined {
  const parsed = cursor ? decodeCursor(cursor) : null;
  if (typeof parsed?.at !== "string" || Number.isNaN(Date.parse(parsed.at))) return undefined;
  if (typeof parsed.id !== "string" || !isUuid(parsed.id)) return undefined;

  const at = new Date(parsed.at);
  return or(lt(column, at), and(eq(column, at), gt(doc.id, parsed.id)));
}

function toPage<T extends { id: string }>(
  rows: T[],
  limit: number,
  at: (item: T) => Date | null,
): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);

  return {
    items,
    nextCursor:
      rows.length > limit && last
        ? encodeCursor({ at: at(last)?.toISOString(), id: last.id })
        : null,
  };
}

export function createDocumentQueries({ db, ids }: DocumentQueryDeps) {
  return {
    /** Lettura per id, anche dal cestino: `deletedAt` dice dove si trova. */
    async get(docId: string): Promise<Document | null> {
      const row = await findDocumentRow(db, docId);
      if (!row) return null;

      const { content, dropped } = readDocumentContent(row.content, ids);

      return {
        ...toDocumentSummary(row),
        content,
        schemaVersion: row.schemaVersion,
        droppedNodes: dropped,
      };
    },

    /** Pagine attive dalla più recente per modifica; le note restano fuori (ADR-0018). */
    async listPages(filter: ListPagesFilter = {}): Promise<Page<DocumentSummary>> {
      const limit = clampLimit(filter.limit);
      const inSpace =
        filter.spaceId === undefined
          ? undefined
          : filter.spaceId === null
            ? isNull(doc.spaceId)
            : eq(doc.spaceId, filter.spaceId);

      const rows = await db
        .select(documentSummaryColumns)
        .from(doc)
        .where(
          and(
            eq(doc.kind, "page"),
            isNull(doc.deletedAt),
            inSpace,
            afterCursor(doc.updatedAt, filter.cursor),
          ),
        )
        .orderBy(desc(doc.updatedAt), asc(doc.id))
        .limit(limit + 1);

      return toPage(rows, limit, (item) => item.updatedAt);
    },

    /** Cestino: pagine e note cancellate, dalla più recente per cancellazione. */
    async listDeleted(filter: PageFilter = {}): Promise<Page<DeletedDocument>> {
      const limit = clampLimit(filter.limit);
      const active = alias(doc, "active_note");

      const rows = await db
        .select({
          ...documentSummaryColumns,
          ownerHasActiveNote: sql<boolean>`${active.id} is not null`,
        })
        .from(doc)
        // Al massimo una riga: l'indice unico ammette una nota attiva per owner.
        .leftJoin(
          active,
          and(
            eq(active.kind, "note"),
            isNull(active.deletedAt),
            eq(active.ownerType, doc.ownerType),
            eq(active.ownerId, doc.ownerId),
          ),
        )
        .where(and(isNotNull(doc.deletedAt), afterCursor(doc.deletedAt, filter.cursor)))
        .orderBy(desc(doc.deletedAt), asc(doc.id))
        .limit(limit + 1);

      return toPage(rows, limit, (item) => item.deletedAt);
    },
  };
}

export type DocumentQueries = ReturnType<typeof createDocumentQueries>;
