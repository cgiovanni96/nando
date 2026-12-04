import { Alert, Select, Skeleton, Stack, Text, Title } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ApiError } from "@web/lib/api-error";
import { newCommandId } from "@web/lib/ids";
import { updateNotificationSettingsMutationOptions } from "@web/lib/mutations/notifications";
import { formatReminderOffset, offsetChoices } from "@web/lib/notifications/reminder-offsets";
import {
  notificationSettingsQueryOptions,
  type NotificationSettings,
} from "@web/lib/queries/notifications";

type OffsetKind = "allDayOffsetMinutes" | "timedOffsetMinutes";

/**
 * Offset di default dei promemoria (ADR-0029). Ogni scelta si salva subito:
 * il server riregistra le richieste pendenti dei task in «Predefinito».
 */
export function ReminderDefaults() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isBrowser = typeof window !== "undefined";
  const settings = useQuery({ ...notificationSettingsQueryOptions, enabled: isBrowser });

  const update = useMutation({
    ...updateNotificationSettingsMutationOptions,
    onSuccess: () => {
      // La stessa query dà l'etichetta «Predefinito» alla pagina task.
      void queryClient.invalidateQueries({ queryKey: notificationSettingsQueryOptions.queryKey });
      notifications.show({
        message: t("settings.reminders.saved"),
        color: "gray",
        withCloseButton: false,
        p: "sm",
        radius: "sm",
      });
    },
    onError: (error) => {
      notifications.show({
        message: error instanceof ApiError ? error.message : t("settings.reminders.error"),
        color: "red",
        withCloseButton: false,
        p: "sm",
        radius: "sm",
      });
    },
  });

  function change(current: NotificationSettings, kind: OffsetKind, value: string | null) {
    if (value === null || Number(value) === current[kind]) return;

    update.mutate({
      commandId: newCommandId(),
      allDayOffsetMinutes: current.allDayOffsetMinutes,
      timedOffsetMinutes: current.timedOffsetMinutes,
      [kind]: Number(value),
    });
  }

  return (
    <Stack gap="md" maw={560} component="section" aria-labelledby="reminder-defaults-title">
      <Stack gap={4}>
        <Title order={2} size="h4" id="reminder-defaults-title">
          {t("settings.reminders.title")}
        </Title>
        <Text fz="sm" c="dimmed">
          {t("settings.reminders.hint")}
        </Text>
      </Stack>

      {settings.isPending ? (
        <Stack gap="md" aria-busy>
          <Skeleton height={56} />
          <Skeleton height={56} />
        </Stack>
      ) : settings.isError ? (
        <Alert color="red" variant="light">
          {t("settings.reminders.loadError")}
        </Alert>
      ) : (
        <Stack gap="md">
          <Select
            label={t("settings.reminders.allDay")}
            value={String(settings.data.allDayOffsetMinutes)}
            data={offsetChoices(true, settings.data.allDayOffsetMinutes).map((minutes) => ({
              value: String(minutes),
              label: formatReminderOffset(t, true, minutes, settings.data.allDayReferenceTime),
            }))}
            onChange={(value) => change(settings.data, "allDayOffsetMinutes", value)}
            allowDeselect={false}
            disabled={update.isPending}
          />
          <Select
            label={t("settings.reminders.timed")}
            value={String(settings.data.timedOffsetMinutes)}
            data={offsetChoices(false, settings.data.timedOffsetMinutes).map((minutes) => ({
              value: String(minutes),
              label: formatReminderOffset(t, false, minutes),
            }))}
            onChange={(value) => change(settings.data, "timedOffsetMinutes", value)}
            allowDeselect={false}
            disabled={update.isPending}
          />
        </Stack>
      )}
    </Stack>
  );
}
