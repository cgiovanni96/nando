// Mapping dominio -> DTO del centro notifiche: nessun `Date` attraversa il wire.

import { ALL_DAY_REFERENCE_TIME, type Notification, type NotificationSettings } from "@nando/core";

import type { NotificationDto, NotificationSettingsDto } from "./contract/shared";

export function toNotificationDto(notification: Notification): NotificationDto {
  return {
    id: notification.id,
    source: notification.source,
    entityRef: { type: notification.entityType, id: notification.entityId },
    trigger: notification.trigger,
    title: notification.title,
    body: notification.body,
    deepLink: notification.deepLink,
    priority: notification.priority,
    createdAt: notification.createdAt.toISOString(),
    readAt: notification.readAt?.toISOString() ?? null,
    dismissedAt: notification.dismissedAt?.toISOString() ?? null,
    resolvedAt: notification.resolvedAt?.toISOString() ?? null,
    resolutionReason: notification.resolutionReason,
  };
}

/** Solo i campi attivi in M3: digest e quiet hours restano fuori dal wire. */
export function toNotificationSettingsDto(settings: NotificationSettings): NotificationSettingsDto {
  return {
    allDayOffsetMinutes: settings.allDayOffsetMinutes,
    allDayReferenceTime: ALL_DAY_REFERENCE_TIME,
    timedOffsetMinutes: settings.timedOffsetMinutes,
    timeZone: settings.timeZone,
    version: settings.version,
    updatedAt: settings.updatedAt?.toISOString() ?? null,
  };
}
