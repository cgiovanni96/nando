import { and, asc, eq, inArray, isNull, lt, lte, ne, sql } from "drizzle-orm";
import type { Clock, Result } from "@nando/kernel";
import { err, ok } from "@nando/kernel";

import {
  defaultSettings,
  NOTIFICATION_RETENTION_DAYS,
  offsetViolation,
  requestViolation,
  reminderDefaults,
  type Notification,
  type NotificationRequestInput,
  type NotificationSettings,
  type NotificationSettingsUpdate,
  type ResolveTarget,
  type ScheduledNotification,
} from "./domain";
import type {
  CancelPendingInput,
  NotificationCommandDb,
  NotificationDatabase,
  NotificationEventOutbox,
  ResolveInput,
  ResolveResult,
} from "./ports";
import { notification, notificationSettings, scheduledNotification } from "./schema";

const DAY_MS = 86_400_000;

/** Richieste reclamate per transazione dal dispatcher. */
export const DISPATCH_BATCH_SIZE = 100;

export type NotificationCommandDeps = {
  db: NotificationDatabase;
  clock: Clock;
  ids: () => string;
  outbox: NotificationEventOutbox;
  /** Timezone delle preferenze salvate per la prima volta: `OWNER_TIME_ZONE`. */
  defaultTimeZone: string;
};

export type NotificationRef = { notificationId: string; recipientId: string };

export type DispatchResult = { fired: number };

export type PurgeResult = { notifications: number; scheduled: number };

const notFound = { code: "not_found", message: "Notifica non trovata." } as const;

async function runInTransaction<T>(
  db: NotificationDatabase,
  tx: NotificationCommandDb | undefined,
  fn: (conn: NotificationCommandDb) => Promise<T>,
): Promise<T> {
  if (tx) return fn(tx);
  return db.transaction((inner) => fn(inner));
}

async function findRequest(
  conn: NotificationCommandDb,
  recipientId: string,
  requestId: string,
): Promise<ScheduledNotification | null> {
  const [row] = await conn
    .select()
    .from(scheduledNotification)
    .where(
      and(
        eq(scheduledNotification.recipientId, recipientId),
        eq(scheduledNotification.requestId, requestId),
      ),
    )
    .limit(1);

  return row ?? null;
}

async function findNotification(
  conn: NotificationCommandDb,
  ref: NotificationRef,
): Promise<Notification | null> {
  const [row] = await conn
    .select()
    .from(notification)
    .where(
      and(eq(notification.id, ref.notificationId), eq(notification.recipientId, ref.recipientId)),
    )
    .limit(1);

  return row ?? null;
}

/** Legge le preferenze salvate, bloccando la riga per l'aggiornamento. */
async function lockSettings(
  conn: NotificationCommandDb,
  userId: string,
): Promise<NotificationSettings | null> {
  const [row] = await conn
    .select()
    .from(notificationSettings)
    .where(eq(notificationSettings.userId, userId))
    .limit(1)
    .for("update");

  return row ?? null;
}

function scheduledKey(target: ResolveTarget) {
  return "dedupKey" in target
    ? eq(scheduledNotification.dedupKey, target.dedupKey)
    : eq(scheduledNotification.threadKey, target.threadKey);
}

function notificationKey(target: ResolveTarget) {
  return "dedupKey" in target
    ? eq(notification.dedupKey, target.dedupKey)
    : eq(notification.threadKey, target.threadKey);
}

function targetKey(target: ResolveTarget): string {
  return "dedupKey" in target ? target.dedupKey : target.threadKey;
}

/** Condizione SQL di una notifica attiva: né dismessa né risolta. */
const activeNotification = and(isNull(notification.dismissedAt), isNull(notification.resolvedAt));

export function createNotificationCommands({
  db,
  clock,
  ids,
  outbox,
  defaultTimeZone,
}: NotificationCommandDeps) {
  /**
   * Fa scattare una richiesta reclamata: crea la Notification, applica il
   * supersede nel thread e chiude la richiesta. La riga è già bloccata da
   * `FOR UPDATE SKIP LOCKED`, e l'indice unico su `(recipientId, requestId)`
   * resta la seconda difesa contro un doppio scatto.
   */
  async function fire(
    conn: NotificationCommandDb,
    request: ScheduledNotification,
    now: Date,
  ): Promise<boolean> {
    const [created] = await conn
      .insert(notification)
      .values({
        id: ids(),
        requestId: request.requestId,
        recipientId: request.recipientId,
        dedupKey: request.dedupKey,
        threadKey: request.threadKey,
        source: request.source,
        entityType: request.entityType,
        entityId: request.entityId,
        trigger: request.trigger,
        title: request.title,
        body: request.body,
        deepLink: request.deepLink,
        priority: request.priority,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: notification.id });

    if (created) {
      // Supersede (ADR-0006): il segnale nuovo risolve i non letti del thread.
      await conn
        .update(notification)
        .set({
          resolvedAt: now,
          resolutionReason: "superseded",
          supersededBy: created.id,
          updatedAt: now,
        })
        .where(
          and(
            eq(notification.recipientId, request.recipientId),
            eq(notification.threadKey, request.threadKey),
            ne(notification.id, created.id),
            isNull(notification.readAt),
            activeNotification,
          ),
        );

      // Il thread indicato dal producer si chiude con questo segnale: l'overdue
      // risolve il promemoria ancora attivo della stessa occorrenza (ADR-0029).
      if (request.resolvesThreadKey) {
        await conn
          .update(notification)
          .set({
            resolvedAt: now,
            resolutionReason: "superseded",
            supersededBy: created.id,
            updatedAt: now,
          })
          .where(
            and(
              eq(notification.recipientId, request.recipientId),
              eq(notification.threadKey, request.resolvesThreadKey),
              activeNotification,
            ),
          );
      }
    }

    await conn
      .update(scheduledNotification)
      .set({ status: "fired", firedAt: now, updatedAt: now })
      .where(eq(scheduledNotification.id, request.id));

    return created !== undefined;
  }

  /**
   * Registrazione sulla connessione del chiamante: un `requestId` già visto
   * restituisce la sua riga, una pendente con la stessa `dedupKey` passa a
   * `cancelled` con motivo `rescheduled` e la nuova ne prende il posto.
   */
  async function register(
    conn: NotificationCommandDb,
    input: NotificationRequestInput,
  ): Promise<Result<ScheduledNotification>> {
    const existing = await findRequest(conn, input.recipientId, input.requestId);
    if (existing) return ok(existing);

    const now = clock.now();

    await conn
      .update(scheduledNotification)
      .set({
        status: "cancelled",
        cancelledAt: now,
        resolutionReason: "rescheduled",
        updatedAt: now,
      })
      .where(
        and(
          eq(scheduledNotification.recipientId, input.recipientId),
          eq(scheduledNotification.dedupKey, input.dedupKey),
          eq(scheduledNotification.status, "pending"),
        ),
      );

    const [created] = await conn
      .insert(scheduledNotification)
      .values({
        id: ids(),
        requestId: input.requestId,
        recipientId: input.recipientId,
        dedupKey: input.dedupKey,
        threadKey: input.threadKey,
        source: input.source,
        entityType: input.entityRef.type,
        entityId: input.entityRef.id,
        trigger: input.trigger,
        triggerAt: input.triggerAt,
        timeZone: input.timeZone,
        title: input.title.trim(),
        body: input.body,
        deepLink: input.deepLink,
        priority: input.priority,
        resolvesThreadKey: input.resolvesThreadKey ?? null,
        status: "pending",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();

    if (created) return ok(created);

    // Una registrazione concorrente ha vinto: con lo stesso `requestId` è
    // un replay, altrimenti il chiamante riprova.
    const raced = await findRequest(conn, input.recipientId, input.requestId);
    if (raced) return ok(raced);

    return err({
      code: "version_conflict",
      message: "Richiesta di notifica concorrente sulla stessa dedupKey.",
      retryable: true,
    });
  }

  /** Un giro del dispatcher su un lotto: una transazione, righe bloccate. */
  async function dispatchBatch(limit: number): Promise<{ claimed: number; fired: number }> {
    return db.transaction(async (conn) => {
      const now = clock.now();
      const due = await conn
        .select()
        .from(scheduledNotification)
        .where(
          and(
            eq(scheduledNotification.status, "pending"),
            lte(scheduledNotification.triggerAt, now),
          ),
        )
        .orderBy(asc(scheduledNotification.triggerAt), asc(scheduledNotification.id))
        .limit(limit)
        .for("update", { skipLocked: true });

      let fired = 0;

      // In ordine di scatto: nello stesso thread il più recente supera gli altri.
      for (const request of due) {
        if (await fire(conn, request, now)) fired += 1;
      }

      return { claimed: due.length, fired };
    });
  }

  return {
    /**
     * Registra una richiesta del producer. Un `requestId` già visto restituisce
     * la riga esistente senza scrivere. Una richiesta nuova con la `dedupKey`
     * di una pendente la sostituisce: la vecchia passa a `cancelled` con
     * motivo `rescheduled`. Un `triggerAt` già passato scatta al prossimo giro
     * del dispatcher.
     */
    async request(
      input: NotificationRequestInput,
      tx?: NotificationCommandDb,
    ): Promise<Result<ScheduledNotification>> {
      const violation = requestViolation(input);
      if (violation) return err(violation);

      return runInTransaction(db, tx, (conn) => register(conn, input));
    },

    /**
     * Come `request`, solo se per la `dedupKey` c'è già una richiesta
     * pendente: senza, non scrive nulla e restituisce `null`. Un `requestId`
     * già visto restituisce la sua riga.
     */
    async replacePending(
      input: NotificationRequestInput,
      tx?: NotificationCommandDb,
    ): Promise<Result<ScheduledNotification | null>> {
      const violation = requestViolation(input);
      if (violation) return err(violation);

      return runInTransaction(db, tx, async (conn) => {
        const existing = await findRequest(conn, input.recipientId, input.requestId);
        if (existing) return ok(existing);

        const [pending] = await conn
          .select({ id: scheduledNotification.id })
          .from(scheduledNotification)
          .where(
            and(
              eq(scheduledNotification.recipientId, input.recipientId),
              eq(scheduledNotification.dedupKey, input.dedupKey),
              eq(scheduledNotification.status, "pending"),
            ),
          )
          .limit(1);

        if (!pending) return ok(null);
        return register(conn, input);
      });
    },

    /** Cancella la richiesta pendente della `dedupKey`; le notifiche attive restano. */
    async cancelPending(
      input: CancelPendingInput,
      tx?: NotificationCommandDb,
    ): Promise<Result<number>> {
      const conn = tx ?? db;
      const now = clock.now();
      const cancelled = await conn
        .update(scheduledNotification)
        .set({
          status: "cancelled",
          cancelledAt: now,
          resolutionReason: input.reason,
          updatedAt: now,
        })
        .where(
          and(
            eq(scheduledNotification.recipientId, input.recipientId),
            eq(scheduledNotification.dedupKey, input.dedupKey),
            eq(scheduledNotification.status, "pending"),
          ),
        )
        .returning({ id: scheduledNotification.id });

      return ok(cancelled.length);
    },

    /**
     * Chiude una notifica logica o un thread: le richieste pendenti passano a
     * `cancelled` e le notifiche attive ricevono `resolvedAt`, con lo stesso
     * motivo. Ripetere la chiamata non cambia nulla.
     */
    async resolve(input: ResolveInput, tx?: NotificationCommandDb): Promise<Result<ResolveResult>> {
      if (targetKey(input.target).trim().length === 0) {
        return err({ code: "validation_error", message: "Chiave di risoluzione vuota." });
      }

      return runInTransaction(db, tx, async (conn) => {
        const now = clock.now();

        const cancelled =
          input.includePending === false
            ? []
            : await conn
                .update(scheduledNotification)
                .set({
                  status: "cancelled",
                  cancelledAt: now,
                  resolutionReason: input.reason,
                  updatedAt: now,
                })
                .where(
                  and(
                    eq(scheduledNotification.recipientId, input.recipientId),
                    scheduledKey(input.target),
                    eq(scheduledNotification.status, "pending"),
                  ),
                )
                .returning({ id: scheduledNotification.id });

        const resolved = await conn
          .update(notification)
          .set({ resolvedAt: now, resolutionReason: input.reason, updatedAt: now })
          .where(
            and(
              eq(notification.recipientId, input.recipientId),
              notificationKey(input.target),
              activeNotification,
            ),
          )
          .returning({ id: notification.id });

        return ok({ cancelled: cancelled.length, resolved: resolved.length });
      });
    },

    /** Segna come letta. Una notifica già letta resta com'è. */
    async markRead(
      ref: NotificationRef,
      tx?: NotificationCommandDb,
    ): Promise<Result<Notification>> {
      const conn = tx ?? db;
      const existing = await findNotification(conn, ref);
      if (!existing) return err(notFound);
      if (existing.readAt !== null) return ok(existing);

      const now = clock.now();
      const [updated] = await conn
        .update(notification)
        .set({ readAt: now, updatedAt: now })
        .where(eq(notification.id, existing.id))
        .returning();

      return updated ? ok(updated) : err(notFound);
    },

    /** Toglie la notifica dal centro. Dismiss implica read (ADR-0006). */
    async dismiss(ref: NotificationRef, tx?: NotificationCommandDb): Promise<Result<Notification>> {
      const conn = tx ?? db;
      const existing = await findNotification(conn, ref);
      if (!existing) return err(notFound);
      if (existing.dismissedAt !== null) return ok(existing);

      const now = clock.now();
      const [updated] = await conn
        .update(notification)
        .set({ readAt: existing.readAt ?? now, dismissedAt: now, updatedAt: now })
        .where(eq(notification.id, existing.id))
        .returning();

      return updated ? ok(updated) : err(notFound);
    },

    /** Segna come lette tutte le notifiche attive non lette del destinatario. */
    async markAllRead(
      input: { recipientId: string },
      tx?: NotificationCommandDb,
    ): Promise<Result<{ updated: number }>> {
      const conn = tx ?? db;
      const now = clock.now();
      const updated = await conn
        .update(notification)
        .set({ readAt: now, updatedAt: now })
        .where(
          and(
            eq(notification.recipientId, input.recipientId),
            isNull(notification.readAt),
            activeNotification,
          ),
        )
        .returning({ id: notification.id });

      return ok({ updated: updated.length });
    },

    /**
     * Cambia gli offset di default. Se cambiano davvero, scrive
     * `NotificationSettingsChanged` nella stessa transazione: il producer di
     * Tasks riregistra le richieste pendenti dei task in `default` (ADR-0029).
     */
    async updateSettings(
      input: NotificationSettingsUpdate & { userId: string },
      tx?: NotificationCommandDb,
    ): Promise<Result<NotificationSettings>> {
      const update = {
        allDayOffsetMinutes: input.allDayOffsetMinutes,
        timedOffsetMinutes: input.timedOffsetMinutes,
      };
      const violation = offsetViolation(update);
      if (violation) return err(violation);

      return runInTransaction(db, tx, async (conn) => {
        const now = clock.now();
        const stored = await lockSettings(conn, input.userId);
        const current = stored ?? defaultSettings(input.userId, defaultTimeZone);

        if (
          current.allDayOffsetMinutes === update.allDayOffsetMinutes &&
          current.timedOffsetMinutes === update.timedOffsetMinutes
        ) {
          return ok(current);
        }

        const [saved] = stored
          ? await conn
              .update(notificationSettings)
              .set({ ...update, version: stored.version + 1, updatedAt: now })
              .where(eq(notificationSettings.userId, input.userId))
              .returning()
          : await conn
              .insert(notificationSettings)
              .values({
                userId: input.userId,
                timeZone: current.timeZone,
                ...update,
                version: 1,
                createdAt: now,
                updatedAt: now,
              })
              .onConflictDoNothing()
              .returning();

        if (!saved) {
          return err({
            code: "version_conflict",
            message: "Le preferenze sono state salvate in parallelo: riprova.",
            retryable: true,
          });
        }

        await outbox.append(conn, {
          type: "NotificationSettingsChanged",
          userId: saved.userId,
          ...reminderDefaults(saved),
          version: saved.version,
          occurredAt: now,
        });

        return ok(saved);
      });
    },

    /**
     * Dispatcher (ADR-0029): reclama le richieste pendenti dovute con
     * `FOR UPDATE SKIP LOCKED`, a lotti, finché ce ne sono. Due dispatcher
     * concorrenti si dividono le righe e non creano doppioni.
     */
    async dispatchDue(options: { batchSize?: number } = {}): Promise<DispatchResult> {
      const batchSize = options.batchSize ?? DISPATCH_BATCH_SIZE;
      let fired = 0;

      for (;;) {
        const batch = await dispatchBatch(batchSize);
        fired += batch.fired;
        if (batch.claimed < batchSize) break;
      }

      return { fired };
    },

    /**
     * Retention (ADR-0011): cancella le Notification create da oltre 30 giorni
     * e le ScheduledNotification chiuse da oltre 30 giorni. Le pendenti
     * restano, qualunque sia la loro età.
     */
    async purgeExpired(): Promise<PurgeResult> {
      const cutoff = new Date(clock.now().getTime() - NOTIFICATION_RETENTION_DAYS * DAY_MS);

      return db.transaction(async (conn) => {
        const notifications = await conn
          .delete(notification)
          .where(lt(notification.createdAt, cutoff))
          .returning({ id: notification.id });

        const scheduled = await conn
          .delete(scheduledNotification)
          .where(
            and(
              inArray(scheduledNotification.status, ["fired", "cancelled"]),
              // Il confronto è SQL grezzo: l'istante passa come ISO, non come Date.
              sql`coalesce(${scheduledNotification.firedAt}, ${scheduledNotification.cancelledAt}) < ${cutoff.toISOString()}::timestamptz`,
            ),
          )
          .returning({ id: scheduledNotification.id });

        return { notifications: notifications.length, scheduled: scheduled.length };
      });
    },
  };
}

export type NotificationCommands = ReturnType<typeof createNotificationCommands>;
