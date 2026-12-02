import { and, count, desc, eq, isNull, lt } from "drizzle-orm";

import { clampLimit, decodeIdCursor, encodeCursor } from "../db/cursor";
import {
  defaultSettings,
  reminderDefaults,
  type Notification,
  type NotificationSettings,
  type ReminderDefaults,
} from "./domain";
import type { NotificationCommandDb, NotificationDatabase } from "./ports";
import { notification, notificationSettings } from "./schema";

export type NotificationQueryDeps = {
  db: NotificationDatabase;
  /** Timezone delle preferenze di chi non le ha mai salvate. */
  defaultTimeZone: string;
};

export type ActiveNotificationsFilter = {
  recipientId: string;
  cursor: string | null;
  limit?: number;
};

export type ActiveNotificationsPage = {
  items: Notification[];
  nextCursor: string | null;
  /** Badge: notifiche non lette e non risolte, su tutte le pagine. */
  unreadCount: number;
};

export function createNotificationQueries({ db, defaultTimeZone }: NotificationQueryDeps) {
  async function settings(
    userId: string,
    conn: NotificationCommandDb = db,
  ): Promise<NotificationSettings> {
    const [row] = await conn
      .select()
      .from(notificationSettings)
      .where(eq(notificationSettings.userId, userId))
      .limit(1);

    return row ?? defaultSettings(userId, defaultTimeZone);
  }

  return {
    /**
     * Centro notifiche: le attive (né dismesse né risolte), dalla più recente.
     * Cursore keyset sull'id UUIDv7, discendente. Il conteggio del badge
     * esclude le lette, e quindi le dismesse (dismiss implica read).
     */
    async listActive(filter: ActiveNotificationsFilter): Promise<ActiveNotificationsPage> {
      const limit = clampLimit(filter.limit);
      const conditions = [
        eq(notification.recipientId, filter.recipientId),
        isNull(notification.dismissedAt),
        isNull(notification.resolvedAt),
      ];

      if (filter.cursor) {
        const cursorId = decodeIdCursor(filter.cursor);
        if (cursorId) conditions.push(lt(notification.id, cursorId));
      }

      const rows = await db
        .select()
        .from(notification)
        .where(and(...conditions))
        .orderBy(desc(notification.id))
        .limit(limit + 1);

      const [badge] = await db
        .select({ value: count() })
        .from(notification)
        .where(
          and(
            eq(notification.recipientId, filter.recipientId),
            isNull(notification.readAt),
            isNull(notification.resolvedAt),
          ),
        );

      const hasMore = rows.length > limit;
      const items = hasMore ? rows.slice(0, limit) : rows;
      const last = items.at(-1);

      return {
        items,
        nextCursor: hasMore && last ? encodeCursor({ id: last.id }) : null,
        unreadCount: badge?.value ?? 0,
      };
    },

    /** Preferenze salvate o, se non ce ne sono, i default. */
    settings,

    /** Offset di default che il producer usa per calcolare `triggerAt`. */
    async reminderDefaults(
      recipientId: string,
      conn: NotificationCommandDb = db,
    ): Promise<ReminderDefaults> {
      return reminderDefaults(await settings(recipientId, conn));
    },
  };
}

export type NotificationQueries = ReturnType<typeof createNotificationQueries>;
