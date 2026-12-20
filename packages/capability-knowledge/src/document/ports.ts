import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

export type DocumentDatabase = PostgresJsDatabase;

/** Transazione Drizzle compatibile con le query dei comandi. */
export type DocumentTransaction = Parameters<Parameters<DocumentDatabase["transaction"]>[0]>[0];

/** Connessione usata da un comando: il db del modulo o la transazione di idempotenza. */
export type DocumentCommandDb = DocumentDatabase | DocumentTransaction;

export type DocumentSpaceSnapshot = {
  id: string;
  archivedAt: Date | null;
  deletedAt: Date | null;
};

export type DocumentTaskSnapshot = {
  spaceId: string | null;
  deletedAt: Date | null;
};

/** Porta verso Space: colloca una pagina e verifica l'owner di una nota. */
export interface DocumentSpacePort {
  get(spaceId: string): Promise<DocumentSpaceSnapshot | null>;
}

/** Porta verso Task: verifica l'owner di una nota. */
export interface DocumentTaskPort {
  get(taskId: string): Promise<DocumentTaskSnapshot | null>;
}
