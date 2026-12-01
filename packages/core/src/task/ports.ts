import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";

import type { TaskSpaceSnapshot } from "./domain";
import type { TaskEvent } from "./events";

export type TaskDatabase = PostgresJsDatabase;

/** Transazione Drizzle compatibile con le query dei comandi. */
export type TaskTransaction = Parameters<Parameters<TaskDatabase["transaction"]>[0]>[0];

/** Connessione usata da un comando: il db del modulo o la transazione di idempotenza. */
export type TaskCommandDb = TaskDatabase | TaskTransaction;

/**
 * Porta verso Space: il modulo Task non importa query o schema dell'altro
 * modulo. Il composition root la implementa con `spaceModule.queries.get`.
 */
export interface TaskSpacePort {
  get(spaceId: string): Promise<TaskSpaceSnapshot | null>;
}

/**
 * Porta verso l'outbox: i comandi registrano i loro eventi sulla connessione
 * della stessa transazione dell'aggregato, che così committano o falliscono
 * insieme (ADR-0003). Il composition root la implementa con `appendOutbox` di
 * @nando/platform; il core non importa quell'infrastruttura.
 */
export interface TaskEventOutbox {
  append(conn: TaskCommandDb, event: TaskEvent): Promise<void>;
}
