/**
 * Eventi del modulo Notifications, scritti nell'outbox nella stessa
 * transazione dell'aggregato (ADR-0003).
 *
 * - `NotificationSettingsChanged`: gli offset di default sono cambiati. Il
 *   producer di Tasks (NAS-166) lo consuma e riregistra le richieste pendenti
 *   dei task con promemoria `default` (ADR-0029).
 */
export type NotificationSettingsChanged = {
  type: "NotificationSettingsChanged";
  userId: string;
  allDayOffsetMinutes: number;
  allDayReferenceTime: string;
  timedOffsetMinutes: number;
  version: number;
  occurredAt: Date;
};

export type NotificationEvent = NotificationSettingsChanged;

/** Record dell'outbox pronto per la scrittura, sulla stessa transazione. */
export type NotificationOutboxRecord = {
  type: string;
  aggregateType: "notification_settings";
  aggregateId: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
};

/** Traduce l'evento nel record dell'outbox: `type` in colonna, istanti in ISO. */
export function toNotificationOutboxRecord(event: NotificationEvent): NotificationOutboxRecord {
  const { type, occurredAt, ...rest } = event;

  return {
    type,
    aggregateType: "notification_settings",
    aggregateId: event.userId,
    occurredAt,
    payload: { ...rest, occurredAt: occurredAt.toISOString() },
  };
}
