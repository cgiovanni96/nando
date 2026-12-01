import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const OUTBOX_STATUSES = ["pending", "published", "failed", "cancelled"] as const;

export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

export const outbox = pgTable(
  "outbox",
  {
    eventId: uuid("event_id").primaryKey(),
    type: text("type").notNull(),
    version: integer("version").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: uuid("aggregate_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status").$type<OutboxStatus>().notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "outbox_status_check",
      sql`${table.status} in ('pending', 'published', 'failed', 'cancelled')`,
    ),
    index("outbox_status_occurred_at_idx").on(table.status, table.occurredAt),
    index("outbox_published_at_idx").on(table.publishedAt),
  ],
);
