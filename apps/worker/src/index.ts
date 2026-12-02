import { createTaskNotificationProducer } from "@nando/core";
import { systemClock } from "@nando/kernel";
import {
  assertOwner,
  createDatabase,
  createLogger,
  loadEnv,
  parseWorkerConfig,
  startJobRuntime,
} from "@nando/platform";

import { createConsumers } from "./consumers";
import { createNotificationDispatchJob, createNotificationRetentionJob } from "./notification-jobs";
import { createWorkerNotificationModule } from "./notification-module";
import { createSeriesWindowJob } from "./series-window";
import { createWorkerTaskModule } from "./task-module";

export const WORKER_MODULE = "worker" as const;

const bootstrapLogger = createLogger({
  level: "info",
  service: "worker",
  pretty: process.env.NODE_ENV !== "production",
});

async function main() {
  loadEnv();
  const config = parseWorkerConfig();
  const logger = createLogger({
    level: config.LOG_LEVEL,
    service: "worker",
    pretty: config.NODE_ENV === "development",
  });
  const { db, close } = createDatabase(config.DATABASE_URL);

  try {
    await assertOwner(db, config.OWNER_USER_ID);
  } catch (error) {
    await close();
    throw error;
  }

  // Il worker scrive il dominio solo attraverso i comandi del core: qui
  // costruisce i moduli e passa i comandi ai job pianificati.
  const tasks = createWorkerTaskModule({
    db,
    clock: systemClock,
    timeZone: config.OWNER_TIME_ZONE,
  });

  const notifications = createWorkerNotificationModule({
    db,
    clock: systemClock,
    timeZone: config.OWNER_TIME_ZONE,
  });

  // Producer di Tasks verso Notifications: usa solo la porta NotificationRequest.
  const taskNotifications = createTaskNotificationProducer({
    notifications: notifications.ports.requests,
    recipientId: config.OWNER_USER_ID,
    clock: systemClock,
  });

  const runtime = await startJobRuntime({
    databaseUrl: config.DATABASE_URL,
    db,
    logger,
    consumers: createConsumers({ taskNotifications }),
    scheduledJobs: [
      createSeriesWindowJob({ tasks, logger }),
      createNotificationDispatchJob({ notifications, logger }),
      createNotificationRetentionJob({ notifications, logger }),
    ],
  }).catch(async (error: unknown) => {
    await close();
    throw error;
  });

  logger.info({}, "worker ready");

  let stopping = false;

  async function shutdown(signal: string) {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, "worker received signal, stopping");
    await runtime.stop();
    await close();
    logger.info({}, "worker stopped");
    process.exit(0);
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error: unknown) => {
  bootstrapLogger.error({ err: error }, "worker failed to start");
  process.exit(1);
});
