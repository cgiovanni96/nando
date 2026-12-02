import type { Clock } from "@nando/kernel";

import { createNotificationCommands } from "./commands";
import type {
  NotificationDatabase,
  NotificationEventOutbox,
  NotificationRequestPort,
} from "./ports";
import { createNotificationQueries } from "./queries";

export type NotificationModuleDeps = {
  db: NotificationDatabase;
  clock: Clock;
  ids: () => string;
  outbox: NotificationEventOutbox;
  /** Timezone delle preferenze non ancora salvate: `OWNER_TIME_ZONE`. */
  defaultTimeZone: string;
};

/**
 * Modulo Notifications (ADR-0006, ADR-0029). `ports.requests` è la porta
 * `NotificationRequest` dei producer; `commands` e `queries` servono alle route
 * del centro notifiche e ai job del worker.
 */
export function createNotificationModule({
  db,
  clock,
  ids,
  outbox,
  defaultTimeZone,
}: NotificationModuleDeps) {
  const commands = createNotificationCommands({ db, clock, ids, outbox, defaultTimeZone });
  const queries = createNotificationQueries({ db, defaultTimeZone });

  const requests: NotificationRequestPort = {
    request: (input, tx) => commands.request(input, tx),
    resolve: (input, tx) => commands.resolve(input, tx),
    replacePending: (input, tx) => commands.replacePending(input, tx),
    cancelPending: (input, tx) => commands.cancelPending(input, tx),
    reminderDefaults: (recipientId, tx) => queries.reminderDefaults(recipientId, tx),
  };

  return { commands, queries, ports: { requests } };
}

export type NotificationModule = ReturnType<typeof createNotificationModule>;
