import { mutationOptions } from "@tanstack/react-query";
import type { InferRequestType } from "hono/client";

import { toApiError } from "@web/lib/api-error";
import { browserApiClient } from "@web/lib/browser-api-client";

/** Body dei comandi, derivati dal contract della route: nessuna seconda copia. */
type ReadEndpoint = (typeof browserApiClient.api.notifications)[":notificationId"]["read"]["$post"];
type SettingsEndpoint = typeof browserApiClient.api.notifications.settings.$post;

export type NotificationCommandInput = InferRequestType<ReadEndpoint>["json"];
export type UpdateNotificationSettingsInput = InferRequestType<SettingsEndpoint>["json"];

export async function readNotification({
  notificationId,
  input,
}: {
  notificationId: string;
  input: NotificationCommandInput;
}) {
  const response = await browserApiClient.api.notifications[":notificationId"].read.$post({
    param: { notificationId },
    json: input,
  });

  if (!response.ok) {
    throw await toApiError(response, "Non è stato possibile segnare la notifica come letta.");
  }

  return response.json();
}

export const readNotificationMutationOptions = mutationOptions({
  mutationFn: readNotification,
});

export async function dismissNotification({
  notificationId,
  input,
}: {
  notificationId: string;
  input: NotificationCommandInput;
}) {
  const response = await browserApiClient.api.notifications[":notificationId"].dismiss.$post({
    param: { notificationId },
    json: input,
  });

  if (!response.ok) {
    throw await toApiError(response, "Non è stato possibile rimuovere la notifica.");
  }

  return response.json();
}

export const dismissNotificationMutationOptions = mutationOptions({
  mutationFn: dismissNotification,
});

export async function readAllNotifications(input: NotificationCommandInput) {
  const response = await browserApiClient.api.notifications["read-all"].$post({ json: input });

  if (!response.ok) {
    throw await toApiError(response, "Non è stato possibile segnare le notifiche come lette.");
  }

  return response.json();
}

export const readAllNotificationsMutationOptions = mutationOptions({
  mutationFn: readAllNotifications,
});

export async function updateNotificationSettings(input: UpdateNotificationSettingsInput) {
  const response = await browserApiClient.api.notifications.settings.$post({ json: input });

  if (!response.ok) {
    throw await toApiError(response, "Non è stato possibile salvare le preferenze.");
  }

  return response.json();
}

export const updateNotificationSettingsMutationOptions = mutationOptions({
  mutationFn: updateNotificationSettings,
});
