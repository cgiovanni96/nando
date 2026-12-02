import type { NotificationModule } from "@nando/core";
import type { Logger, ScheduledJob } from "@nando/platform";

/** Coda del dispatcher delle notifiche (ADR-0029). */
export const NOTIFICATION_DISPATCH_QUEUE = "notification.dispatch";

/** Ogni minuto: un promemoria arriva con al più un minuto di ritardo. */
export const NOTIFICATION_DISPATCH_CRON = "* * * * *";

/** Coda della purge delle notifiche (ADR-0011). */
export const NOTIFICATION_RETENTION_QUEUE = "notification.retention";

/** Ogni notte, dopo la ritenzione dell'outbox. */
export const NOTIFICATION_RETENTION_CRON = "45 3 * * *";

/**
 * Dispatcher: chiama il comando del core, che reclama le richieste dovute e
 * crea le notifiche. Un errore fa fallire il job e pg-boss lo riprova; al
 * giro successivo le richieste ancora pendenti scattano comunque.
 */
export function createNotificationDispatchJob({
  notifications,
  logger,
}: {
  notifications: NotificationModule;
  logger: Logger;
}): ScheduledJob {
  return {
    name: NOTIFICATION_DISPATCH_QUEUE,
    cron: NOTIFICATION_DISPATCH_CRON,
    run: async () => {
      const result = await notifications.commands.dispatchDue();

      if (result.fired > 0) {
        logger.info({ fired: result.fired }, "Notifiche create dal dispatcher.");
      }
    },
  };
}

/** Purge giornaliera: notifiche e richieste chiuse oltre i 30 giorni. */
export function createNotificationRetentionJob({
  notifications,
  logger,
}: {
  notifications: NotificationModule;
  logger: Logger;
}): ScheduledJob {
  return {
    name: NOTIFICATION_RETENTION_QUEUE,
    cron: NOTIFICATION_RETENTION_CRON,
    run: async () => {
      const result = await notifications.commands.purgeExpired();

      logger.info(
        { notifications: result.notifications, scheduled: result.scheduled },
        "Ritenzione delle notifiche completata.",
      );
    },
  };
}
