export {
  apiConfigSchema,
  ConfigError,
  migrateConfigSchema,
  parseApiConfig,
  parseMigrateConfig,
  parseSeedConfig,
  parseWebConfig,
  parseWorkerConfig,
  seedConfigSchema,
  webConfigSchema,
  workerConfigSchema,
  type ApiConfig,
  type MigrateConfig,
  type SeedConfig,
  type WebConfig,
  type WorkerConfig,
} from "./config/config";
export { loadEnv } from "./config/env";
export {
  createLogger,
  LOG_LEVELS,
  type LogFields,
  type Logger,
  type LogLevel,
} from "./logging/logger";
export { createDatabase, type Database, type DatabaseHandle } from "./db/client";
export { defaultMigrationsFolder, resolveMigrationsFolder, runMigrations } from "./db/migrate";
export { assertOwner, ownerExists, seedOwner } from "./db/owner";
export {
  createTestDatabase,
  requireTestDatabaseUrl,
  TEST_OWNER_ID,
  truncateAll,
} from "./db/testing";
export { consumerReceipt } from "./db/schema/consumer-receipt";
export { idempotency } from "./db/schema/idempotency";
export { OUTBOX_STATUSES, outbox, type OutboxStatus } from "./db/schema/outbox";
export { user } from "./db/schema/user";
export {
  hashPayload,
  IdempotencyInProgressError,
  IdempotencyKeyReuseError,
  runIdempotentCommand,
  type CommandTransaction,
  type IdempotentCommandInput,
} from "./idempotency/run";
export { appendOutbox, type OutboxEventInput } from "./outbox/write";
export { deliverEvent, markEventFailed } from "./jobs/delivery";
export { relayPending } from "./jobs/relay";
export { startJobRuntime } from "./jobs/runtime";
export {
  consumerQueue,
  EVENT_DEAD_LETTER_QUEUE,
  OUTBOX_RETENTION_QUEUE,
  type DeliveryJob,
  type EventConsumer,
  type JobRuntime,
  type JobRuntimeOptions,
  type OutboxEnvelope,
  type ScheduledJob,
} from "./jobs/types";
export {
  OUTBOX_RETENTION_DAYS,
  purgeOutbox,
  type OutboxPurgeResult,
} from "./retention/outbox-retention";

// Il database e le migrazioni vivono qui; le capability non li importano direttamente.
export const PLATFORM_MODULE = "platform" as const;
