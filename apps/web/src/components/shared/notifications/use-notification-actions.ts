import { notifications } from "@mantine/notifications";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ApiError } from "@web/lib/api-error";
import { newCommandId } from "@web/lib/ids";
import {
  dismissNotificationMutationOptions,
  readAllNotificationsMutationOptions,
  readNotificationMutationOptions,
} from "@web/lib/mutations/notifications";
import {
  dismissInPage,
  markAllReadInPage,
  markReadInPage,
} from "@web/lib/notifications/notification-cache";
import { notificationsQueryOptions, type NotificationPage } from "@web/lib/queries/notifications";

export type NotificationActions = {
  read: (notificationId: string) => void;
  dismiss: (notificationId: string) => void;
  readAll: () => void;
};

/**
 * Letta, dismiss e «Segna tutte come lette» con aggiornamento ottimistico del
 * badge (ADR-0029). In caso di errore la cache torna allo stato precedente.
 */
export function useNotificationActions(): NotificationActions {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const queryKey = notificationsQueryOptions.queryKey;

  async function patchCache(update: (page: NotificationPage) => NotificationPage) {
    await queryClient.cancelQueries({ queryKey });
    const previous = queryClient.getQueryData(queryKey);
    if (previous) queryClient.setQueryData(queryKey, update(previous));
    return { previous };
  }

  function rollback(error: Error, context: { previous: NotificationPage | undefined } | undefined) {
    if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
    notifications.show({
      message: error instanceof ApiError ? error.message : t("notifications.actionError"),
      color: "red",
      withCloseButton: false,
      p: "sm",
      radius: "sm",
    });
  }

  function settle() {
    void queryClient.invalidateQueries({ queryKey });
  }

  const readMutation = useMutation({
    ...readNotificationMutationOptions,
    onMutate: ({ notificationId }) =>
      patchCache((page) => markReadInPage(page, notificationId, new Date().toISOString())),
    onError: (error, _variables, context) => rollback(error, context),
    onSettled: settle,
  });

  const dismissMutation = useMutation({
    ...dismissNotificationMutationOptions,
    onMutate: ({ notificationId }) => patchCache((page) => dismissInPage(page, notificationId)),
    onError: (error, _variables, context) => rollback(error, context),
    onSettled: settle,
  });

  const readAllMutation = useMutation({
    ...readAllNotificationsMutationOptions,
    onMutate: () => patchCache((page) => markAllReadInPage(page, new Date().toISOString())),
    onError: (error, _variables, context) => rollback(error, context),
    onSettled: settle,
  });

  return {
    read: (notificationId) =>
      readMutation.mutate({ notificationId, input: { commandId: newCommandId() } }),
    dismiss: (notificationId) =>
      dismissMutation.mutate({ notificationId, input: { commandId: newCommandId() } }),
    readAll: () => readAllMutation.mutate({ commandId: newCommandId() }),
  };
}
