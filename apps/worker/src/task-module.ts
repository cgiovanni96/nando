import {
  createSpaceModule,
  createTaskModule,
  toTaskOutboxRecord,
  type InboxSource,
  type TaskModule,
} from "@nando/core";
import { newId, type Clock } from "@nando/kernel";
import { appendOutbox, type Database } from "@nando/platform";

export type WorkerTaskModuleDeps = {
  db: Database;
  clock: Clock;
  /** Timezone IANA dei nuovi task: `OWNER_TIME_ZONE` (ADR-0004). */
  timeZone: string;
};

/**
 * Moduli di dominio del worker, composti come in `createContractApp`
 * dell'api: Space prima, Task poi, legati dalla porta Space e dalla sorgente
 * dell'Inbox. L'outbox traduce l'evento con il mapper condiviso del core, così
 * api e worker scrivono lo stesso record (ADR-0029).
 */
export function createWorkerTaskModule({ db, clock, timeZone }: WorkerTaskModuleDeps): TaskModule {
  const inboxSources: InboxSource[] = [];

  const spaces = createSpaceModule({ db, clock, ids: newId, inboxSources });

  return createTaskModule({
    db,
    clock,
    ids: newId,
    spacePort: {
      get: (spaceId) => spaces.queries.get(spaceId),
    },
    defaultTimeZone: timeZone,
    outbox: {
      append: (conn, event) =>
        appendOutbox(conn, { eventId: newId(), version: 1, ...toTaskOutboxRecord(event) }),
    },
  });
}
