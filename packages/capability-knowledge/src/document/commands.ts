import { spaceViolation } from "@nando/core";
import { err, ok, type Clock, type DomainError, type Result } from "@nando/kernel";
import { and, eq, isNull } from "drizzle-orm";

import {
  DOCUMENT_SCHEMA_VERSION,
  emptyDocumentContent,
  parseDocumentContent,
  readDocumentContent,
} from "../document-schema";
import {
  documentRestoreViolation,
  documentTitleViolation,
  normalizeDocumentTitle,
  type DocumentSummary,
  type NoteOwner,
} from "./domain";
import { documentSummaryColumns, findDocumentRow, toDocumentSummary } from "./mapper";
import type {
  DocumentCommandDb,
  DocumentDatabase,
  DocumentSpacePort,
  DocumentTaskPort,
} from "./ports";
import { doc, type DocumentRow } from "./schema";

export type DocumentCommandDeps = {
  db: DocumentDatabase;
  clock: Clock;
  ids: () => string;
  spacePort: DocumentSpacePort;
  taskPort: DocumentTaskPort;
};

export type CreatePageInput = { title: string; spaceId: string | null };

export type SaveDocumentInput = {
  docId: string;
  expectedVersion: number;
  title: string;
  spaceId: string | null;
  /** JSON ProseMirror non ancora validato. */
  content: unknown;
};

export type DocumentIdInput = { docId: string };

function notFound(): DomainError {
  return { code: "not_found", message: "Documento non trovato." };
}

function versionConflict(currentVersion: number | undefined): DomainError {
  return {
    code: "version_conflict",
    message: "Il documento è stato modificato altrove.",
    details: { currentVersion },
  };
}

function ruleViolation(message: string): DomainError {
  return { code: "domain_rule_violation", message };
}

async function findActiveNote(
  conn: DocumentCommandDb,
  owner: NoteOwner,
): Promise<DocumentSummary | null> {
  const [row] = await conn
    .select(documentSummaryColumns)
    .from(doc)
    .where(
      and(
        eq(doc.kind, "note"),
        eq(doc.ownerType, owner.ownerType),
        eq(doc.ownerId, owner.ownerId),
        isNull(doc.deletedAt),
      ),
    )
    .limit(1);

  return row ?? null;
}

export function createDocumentCommands({
  db,
  clock,
  ids,
  spacePort,
  taskPort,
}: DocumentCommandDeps) {
  async function spaceError(spaceId: string | null): Promise<DomainError | null> {
    if (spaceId === null) return null;
    return spaceViolation(await spacePort.get(spaceId));
  }

  /** Space dell'owner di una nota; `null` se l'owner non esiste o è nel cestino. */
  async function findOwner(owner: NoteOwner): Promise<{ spaceId: string | null } | null> {
    if (owner.ownerType === "space") {
      const space = await spacePort.get(owner.ownerId);
      return space && !space.deletedAt ? { spaceId: space.id } : null;
    }

    const task = await taskPort.get(owner.ownerId);
    return task && !task.deletedAt ? { spaceId: task.spaceId } : null;
  }

  /**
   * Uno Space archiviato è in sola lettura (ADR-0002) anche per la nota del suo
   * owner. Una nota orfana resta scrivibile: si mostra, non si blocca.
   */
  async function writeError(row: DocumentRow): Promise<DomainError | null> {
    if (row.ownerType === null || row.ownerId === null) return spaceError(row.spaceId);

    const owner = await findOwner({ ownerType: row.ownerType, ownerId: row.ownerId });
    return owner ? spaceError(owner.spaceId) : null;
  }

  /** Scrive solo se la versione è ancora quella letta: mai last-write-wins. */
  async function updateAtVersion(
    conn: DocumentCommandDb,
    docId: string,
    version: number,
    values: Partial<typeof doc.$inferInsert>,
  ): Promise<Result<DocumentSummary>> {
    const [updated] = await conn
      .update(doc)
      .set({ ...values, version: version + 1, updatedAt: clock.now() })
      .where(and(eq(doc.id, docId), eq(doc.version, version)))
      .returning(documentSummaryColumns);

    if (updated) return ok(updated);

    const latest = await findDocumentRow(conn, docId);
    return err(versionConflict(latest?.version));
  }

  return {
    /** Pagina nuova e vuota, nello Space indicato o in Inbox. */
    async createPage(
      input: CreatePageInput,
      tx?: DocumentCommandDb,
    ): Promise<Result<DocumentSummary>> {
      const invalid = documentTitleViolation(input.title) ?? (await spaceError(input.spaceId));
      if (invalid) return err(invalid);

      const now = clock.now();
      const [created] = await (tx ?? db)
        .insert(doc)
        .values({
          id: ids(),
          kind: "page",
          title: normalizeDocumentTitle(input.title),
          spaceId: input.spaceId,
          content: emptyDocumentContent(ids),
          schemaVersion: DOCUMENT_SCHEMA_VERSION,
          createdAt: now,
          updatedAt: now,
        })
        .returning(documentSummaryColumns);

      return created ? ok(created) : err({ code: "internal_error", message: "Errore interno." });
    },

    /**
     * Nota dell'owner: quella attiva, oppure una nuova e vuota. Due chiamate
     * insieme trovano la stessa nota, per l'indice unico sull'owner.
     */
    async getOrCreateNote(
      owner: NoteOwner,
      tx?: DocumentCommandDb,
    ): Promise<Result<DocumentSummary>> {
      const conn = tx ?? db;
      const found = await findOwner(owner);

      if (!found) {
        const label = owner.ownerType === "task" ? "Task" : "Space";
        return err({ code: "not_found", message: `${label} non trovato.` });
      }

      const existing = await findActiveNote(conn, owner);
      if (existing) return ok(existing);

      const invalidSpace = await spaceError(found.spaceId);
      if (invalidSpace) return err(invalidSpace);

      const now = clock.now();
      const [created] = await conn
        .insert(doc)
        .values({
          id: ids(),
          kind: "note",
          title: "",
          ownerType: owner.ownerType,
          ownerId: owner.ownerId,
          content: emptyDocumentContent(ids),
          schemaVersion: DOCUMENT_SCHEMA_VERSION,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning(documentSummaryColumns);

      const note = created ?? (await findActiveNote(conn, owner));
      return note ? ok(note) : err({ code: "internal_error", message: "Errore interno." });
    },

    /**
     * Salva titolo, Space e contenuto insieme, se `expectedVersion` è ancora
     * quella corrente. Un documento con parti sconosciute a questo schema non
     * si salva: la scrittura le cancellerebbe (ADR-0016, invariante 7).
     */
    async save(input: SaveDocumentInput, tx?: DocumentCommandDb): Promise<Result<DocumentSummary>> {
      const conn = tx ?? db;

      const invalidTitle = documentTitleViolation(input.title);
      if (invalidTitle) return err(invalidTitle);

      const content = parseDocumentContent(input.content);
      if (!content.ok) return content;

      const current = await findDocumentRow(conn, input.docId);
      if (!current || current.deletedAt) return err(notFound());
      if (current.version !== input.expectedVersion) return err(versionConflict(current.version));

      if (readDocumentContent(current.content, ids).dropped.length > 0) {
        return err(
          ruleViolation(
            "Il documento contiene parti che questa versione non conosce: è in sola lettura.",
          ),
        );
      }

      if (current.kind === "note" && input.spaceId !== null) {
        return err(ruleViolation("Una nota segue il suo proprietario: non ha uno Space proprio."));
      }

      const invalidSpace =
        (await writeError(current)) ??
        (input.spaceId === current.spaceId ? null : await spaceError(input.spaceId));
      if (invalidSpace) return err(invalidSpace);

      return updateAtVersion(conn, current.id, current.version, {
        title: normalizeDocumentTitle(input.title),
        spaceId: input.spaceId,
        content: content.value,
        schemaVersion: DOCUMENT_SCHEMA_VERSION,
      });
    },

    /** Deletion con grazia: scrive `deletedAt`, non elimina la riga. */
    async delete(
      { docId }: DocumentIdInput,
      tx?: DocumentCommandDb,
    ): Promise<Result<DocumentSummary>> {
      const conn = tx ?? db;
      const current = await findDocumentRow(conn, docId);

      if (!current) return err(notFound());
      if (current.deletedAt) return ok(toDocumentSummary(current));

      const invalidSpace = await writeError(current);
      if (invalidSpace) return err(invalidSpace);

      return updateAtVersion(conn, docId, current.version, { deletedAt: clock.now() });
    },

    /**
     * Ripristino entro la finestra di grazia. Una nota non torna se il suo
     * owner ne ha già una nuova: restano uno a uno (ADR-0030).
     */
    async restore(
      { docId }: DocumentIdInput,
      tx?: DocumentCommandDb,
    ): Promise<Result<DocumentSummary>> {
      const conn = tx ?? db;
      const current = await findDocumentRow(conn, docId);

      if (!current) return err(notFound());
      if (!current.deletedAt) return ok(toDocumentSummary(current));

      const expired = documentRestoreViolation(current.deletedAt, clock.now());
      if (expired) return err(expired);

      const { ownerType, ownerId } = current;
      if (ownerType && ownerId && (await findActiveNote(conn, { ownerType, ownerId }))) {
        return err(
          ruleViolation("Il proprietario ha già una nota nuova: questa non si può ripristinare."),
        );
      }

      const invalidSpace = await writeError(current);
      if (invalidSpace) return err(invalidSpace);

      return updateAtVersion(conn, docId, current.version, { deletedAt: null });
    },
  };
}

export type DocumentCommands = ReturnType<typeof createDocumentCommands>;
