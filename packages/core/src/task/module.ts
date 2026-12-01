import type { Clock } from "@nando/kernel";

import { createTaskCommands } from "./commands";
import type { TaskDatabase, TaskEventOutbox, TaskSpacePort } from "./ports";
import { createTaskQueries } from "./queries";

export type TaskModuleDeps = {
  db: TaskDatabase;
  clock: Clock;
  ids: () => string;
  spacePort: TaskSpacePort;
  defaultTimeZone: string;
  outbox: TaskEventOutbox;
};

export function createTaskModule({
  db,
  clock,
  ids,
  spacePort,
  defaultTimeZone,
  outbox,
}: TaskModuleDeps) {
  return {
    commands: createTaskCommands({ db, clock, ids, spacePort, defaultTimeZone, outbox }),
    queries: createTaskQueries({ db, clock }),
  };
}

export type TaskModule = ReturnType<typeof createTaskModule>;
