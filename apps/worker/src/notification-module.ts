import {
  createNotificationModule,
  toNotificationOutboxRecord,
  type NotificationModule,
} from "@nando/core";
import { newId, type Clock } from "@nando/kernel";
import { appendOutbox, type Database } from "@nando/platform";

export type WorkerNotificationModuleDeps = {
  db: Database;
  clock: Clock;
  /** Timezone delle preferenze non ancora salvate: `OWNER_TIME_ZONE`. */
  timeZone: string;
};

/**
 * Modulo Notifications del worker: lo usano il dispatcher, la purge e, da
 * NAS-166, il consumer di Tasks attraverso `ports.requests`. L'outbox usa il
 * mapper condiviso del core, come in `apps/api`.
 */
export function createWorkerNotificationModule({
  db,
  clock,
  timeZone,
}: WorkerNotificationModuleDeps): NotificationModule {
  return createNotificationModule({
    db,
    clock,
    ids: newId,
    defaultTimeZone: timeZone,
    outbox: {
      append: (conn, event) =>
        appendOutbox(conn, { eventId: newId(), version: 1, ...toNotificationOutboxRecord(event) }),
    },
  });
}
