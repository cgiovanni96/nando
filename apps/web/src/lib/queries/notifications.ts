import { queryOptions } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";

import { toApiError } from "@web/lib/api-error";
import { browserApiClient } from "@web/lib/browser-api-client";

type NotificationListResponse = InferResponseType<
  typeof browserApiClient.api.notifications.$get,
  200
>;
type NotificationSettingsResponse = InferResponseType<
  typeof browserApiClient.api.notifications.settings.$get,
  200
>;

export type NotificationPage = NotificationListResponse["data"];
export type NotificationItem = NotificationPage["items"][number];
export type NotificationSettings = NotificationSettingsResponse["data"];

/** Polling del centro (ADR-0029): ogni 60 secondi e al focus, fino all'SSE di M6. */
export const NOTIFICATION_POLL_MS = 60_000;

async function fetchNotifications(): Promise<NotificationPage> {
  const response = await browserApiClient.api.notifications.$get({ query: { limit: "50" } });

  if (!response.ok) {
    throw await toApiError(response, "Non è stato possibile caricare le notifiche.");
  }

  return ((await response.json()) as NotificationListResponse).data;
}

/** Notifiche attive e badge: la prima pagina basta al popover della campanella. */
export const notificationsQueryOptions = queryOptions({
  queryKey: ["notifications", "active"] as const,
  queryFn: fetchNotifications,
  refetchInterval: NOTIFICATION_POLL_MS,
  refetchOnWindowFocus: true,
  staleTime: 30_000,
});

async function fetchNotificationSettings(): Promise<NotificationSettings> {
  const response = await browserApiClient.api.notifications.settings.$get();

  if (!response.ok) {
    throw await toApiError(response, "Non è stato possibile caricare le preferenze.");
  }

  return ((await response.json()) as NotificationSettingsResponse).data;
}

/** Offset di default dei promemoria, per la pagina Impostazioni. */
export const notificationSettingsQueryOptions = queryOptions({
  queryKey: ["notifications", "settings"] as const,
  queryFn: fetchNotificationSettings,
  staleTime: 60_000,
});
