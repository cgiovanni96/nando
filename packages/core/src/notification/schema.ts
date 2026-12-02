import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import type {
  NotificationPriority,
  NotificationSource,
  ResolutionReason,
  ScheduledNotificationStatus,
} from "./domain";

// Notifications non ha FK verso altri moduli né verso `user`: `recipientId` ed
// `entityRef` sono riferimenti senza vincolo (ADR-0003, ADR-0011).

const sourceCheck = (column: unknown) => sql`${column} in ('tasks', 'habits', 'ai', 'system')`;
const priorityCheck = (column: unknown) => sql`${column} in ('low', 'normal', 'high')`;
const reasonCheck = (column: unknown) =>
  sql`${column} is null or ${column} in ('completed', 'cancelled', 'skipped', 'superseded', 'rescheduled')`;

/**
 * Richiesta programmata, stato del dispatcher (ADR-0006). Ogni registrazione
 * è una riga: una nuova richiesta con la stessa `dedupKey` cancella la
 * pendente come `rescheduled` e ne prende il posto, così ogni `requestId`
 * resta riconoscibile per l'idempotenza.
 */
export const scheduledNotification = pgTable(
  "scheduled_notification",
  {
    id: uuid("id").primaryKey(),
    requestId: uuid("request_id").notNull(),
    recipientId: uuid("recipient_id").notNull(),
    dedupKey: text("dedup_key").notNull(),
    threadKey: text("thread_key").notNull(),
    source: text("source").$type<NotificationSource>().notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    trigger: text("trigger").notNull(),
    triggerAt: timestamp("trigger_at", { withTimezone: true }).notNull(),
    timeZone: text("time_zone").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    deepLink: text("deep_link"),
    priority: text("priority").$type<NotificationPriority>().notNull(),
    // Thread chiuso quando la richiesta scatta (ADR-0029): l'overdue chiude il
    // promemoria dell'occorrenza, che sta in un altro thread.
    resolvesThreadKey: text("resolves_thread_key"),
    status: text("status").$type<ScheduledNotificationStatus>().notNull().default("pending"),
    firedAt: timestamp("fired_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    resolutionReason: text("resolution_reason").$type<ResolutionReason>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("scheduled_notification_request_idx").on(table.recipientId, table.requestId),
    // Una sola richiesta pendente per notifica logica (ADR-0006).
    uniqueIndex("scheduled_notification_pending_dedup_idx")
      .on(table.recipientId, table.dedupKey)
      .where(sql`${table.status} = 'pending'`),
    // Il dispatcher legge le pendenti dovute in ordine di scatto.
    index("scheduled_notification_due_idx")
      .on(table.triggerAt)
      .where(sql`${table.status} = 'pending'`),
    index("scheduled_notification_thread_idx").on(table.recipientId, table.threadKey),
    check("scheduled_notification_source_check", sourceCheck(table.source)),
    check("scheduled_notification_priority_check", priorityCheck(table.priority)),
    check(
      "scheduled_notification_status_check",
      sql`${table.status} in ('pending', 'fired', 'cancelled')`,
    ),
    check("scheduled_notification_reason_check", reasonCheck(table.resolutionReason)),
  ],
);

/**
 * Segnale in-app, stato dell'utente (ADR-0006): `unread` → `read` |
 * `dismissed`, più `resolvedAt` quando la sorgente si chiude o un segnale più
 * recente dello stesso thread lo supera.
 */
export const notification = pgTable(
  "notification",
  {
    id: uuid("id").primaryKey(),
    requestId: uuid("request_id").notNull(),
    recipientId: uuid("recipient_id").notNull(),
    dedupKey: text("dedup_key").notNull(),
    threadKey: text("thread_key").notNull(),
    source: text("source").$type<NotificationSource>().notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    trigger: text("trigger").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    deepLink: text("deep_link"),
    priority: text("priority").$type<NotificationPriority>().notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolutionReason: text("resolution_reason").$type<ResolutionReason>(),
    // Nessuna FK: la purge cancella per età, non per catena di supersede.
    supersededBy: uuid("superseded_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Una richiesta scatta una volta sola, anche con due dispatcher.
    uniqueIndex("notification_request_idx").on(table.recipientId, table.requestId),
    index("notification_recipient_created_idx").on(table.recipientId, table.createdAt),
    index("notification_thread_idx").on(table.recipientId, table.threadKey),
    index("notification_dedup_idx").on(table.recipientId, table.dedupKey),
    check("notification_source_check", sourceCheck(table.source)),
    check("notification_priority_check", priorityCheck(table.priority)),
    check("notification_reason_check", reasonCheck(table.resolutionReason)),
    // Dismiss implica read (ADR-0006).
    check(
      "notification_dismiss_read_check",
      sql`${table.dismissedAt} is null or ${table.readAt} is not null`,
    ),
  ],
);

/**
 * Preferenze per utente. Una riga nasce al primo salvataggio: prima valgono i
 * default. Quiet hours e digest restano inattivi fino all'email (v1.1).
 */
export const notificationSettings = pgTable(
  "notification_settings",
  {
    userId: uuid("user_id").primaryKey(),
    timeZone: text("time_zone").notNull(),
    allDayOffsetMinutes: integer("all_day_offset_minutes").notNull().default(1440),
    timedOffsetMinutes: integer("timed_offset_minutes").notNull().default(30),
    quietHoursStart: text("quiet_hours_start").notNull().default("22:00"),
    quietHoursEnd: text("quiet_hours_end").notNull().default("08:00"),
    digestEnabled: boolean("digest_enabled").notNull().default(false),
    digestTime: text("digest_time").notNull().default("08:00"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "notification_settings_offsets_check",
      sql`${table.allDayOffsetMinutes} between 0 and 10080 and ${table.timedOffsetMinutes} between 0 and 10080`,
    ),
  ],
);

export type ScheduledNotificationRow = typeof scheduledNotification.$inferSelect;
export type NotificationRow = typeof notification.$inferSelect;
export type NotificationSettingsRow = typeof notificationSettings.$inferSelect;
