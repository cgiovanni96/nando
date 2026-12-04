import { Group, Select, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ApiError } from "@web/lib/api-error";
import { defaultLocale } from "@web/lib/i18n/config";
import { newCommandId } from "@web/lib/ids";
import { setTaskReminderMutationOptions } from "@web/lib/mutations/tasks";
import {
  DEFAULT_ALL_DAY_REFERENCE_TIME,
  formatReminderOffset,
  offsetChoices,
} from "@web/lib/notifications/reminder-offsets";
import { notificationSettingsQueryOptions } from "@web/lib/queries/notifications";
import type { TaskDetail } from "@web/lib/queries/tasks";
import classes from "./task-page.module.css";

type ReminderMode = TaskDetail["reminderMode"];

/** Default degli offset finché le preferenze non sono caricate (ADR-0029). */
const FALLBACK_OFFSETS = { allDay: 1440, timed: 30 } as const;

const REMINDER_MODES: readonly ReminderMode[] = ["default", "custom", "none"];

function isReminderMode(value: string): value is ReminderMode {
  return (REMINDER_MODES as readonly string[]).includes(value);
}

type ReminderFieldProps = {
  task: TaskDetail & { schedule: NonNullable<TaskDetail["schedule"]> };
  disabled: boolean;
};

/**
 * Riga «Promemoria» della pagina task: Predefinito, Personalizzato con
 * l'offset, Nessun promemoria. Vale per tutto il Task, quindi per la serie, e
 * si salva subito come la regola: non passa dal salvataggio del form.
 */
export function ReminderField({ task, disabled }: ReminderFieldProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isBrowser = typeof window !== "undefined";
  const settings = useQuery({ ...notificationSettingsQueryOptions, enabled: isBrowser });
  const allDay = task.schedule.allDay;
  const referenceTime = settings.data?.allDayReferenceTime ?? DEFAULT_ALL_DAY_REFERENCE_TIME;
  const defaultOffset = settings.data
    ? allDay
      ? settings.data.allDayOffsetMinutes
      : settings.data.timedOffsetMinutes
    : null;
  const isSeries = task.recurrenceRule !== null;

  const mutation = useMutation({
    ...setTaskReminderMutationOptions,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      notifications.show({
        message: t(isSeries ? "task.reminder.savedSeries" : "task.reminder.saved"),
        color: "gray",
        withCloseButton: false,
        p: "sm",
        radius: "sm",
      });
    },
    onError: (error) => {
      notifications.show({
        message: error instanceof ApiError ? error.message : t("task.reminder.error"),
        color: "red",
        withCloseButton: false,
        p: "sm",
        radius: "sm",
      });
    },
  });

  function save(reminderMode: ReminderMode, reminderOffsetMinutes: number | null) {
    mutation.mutate({
      taskId: task.id,
      input: {
        commandId: newCommandId(),
        expectedVersion: task.version,
        reminderMode,
        reminderOffsetMinutes,
      },
    });
  }

  function changeMode(value: string | null) {
    if (value === null || !isReminderMode(value) || value === task.reminderMode) return;
    if (value !== "custom") return save(value, null);

    // Personalizzato parte dall'offset che il task usava, poi si regola.
    const fallback = allDay ? FALLBACK_OFFSETS.allDay : FALLBACK_OFFSETS.timed;
    save("custom", defaultOffset ?? fallback);
  }

  function changeOffset(value: string | null) {
    if (value === null || Number(value) === task.reminderOffsetMinutes) return;
    save("custom", Number(value));
  }

  const defaultLabel =
    defaultOffset === null
      ? t("task.reminder.default")
      : t("task.reminder.defaultWithOffset", {
          offset: lowerFirst(formatReminderOffset(t, allDay, defaultOffset, referenceTime)),
        });
  const hint =
    task.reminderMode === "none"
      ? t("task.reminder.noneHint")
      : isSeries
        ? t("task.reminder.seriesHint")
        : null;
  const locked = disabled || mutation.isPending;

  return (
    <Group gap="xs" wrap="wrap" miw={0}>
      <Select
        value={task.reminderMode}
        onChange={changeMode}
        data={[
          { value: "default", label: defaultLabel },
          { value: "custom", label: t("task.reminder.custom") },
          { value: "none", label: t("task.reminder.none") },
        ]}
        allowDeselect={false}
        disabled={locked}
        aria-label={t("task.properties.reminder")}
        variant="unstyled"
        classNames={{ input: classes.propertyInput }}
        comboboxProps={{ width: "max-content", position: "bottom-start" }}
        size="sm"
        w={260}
      />
      {task.reminderMode === "custom" ? (
        <Select
          value={String(task.reminderOffsetMinutes ?? 0)}
          onChange={changeOffset}
          data={offsetChoices(allDay, task.reminderOffsetMinutes).map((minutes) => ({
            value: String(minutes),
            label: formatReminderOffset(t, allDay, minutes, referenceTime),
          }))}
          allowDeselect={false}
          disabled={locked}
          aria-label={t("task.reminder.offset")}
          variant="unstyled"
          classNames={{ input: classes.propertyInput }}
          comboboxProps={{ width: "max-content", position: "bottom-start" }}
          size="sm"
          w={220}
        />
      ) : null}
      {hint ? (
        <Text fz="xs" c="dimmed">
          {hint}
        </Text>
      ) : null}
    </Group>
  );
}

/** «Il giorno prima…» dopo «Predefinito ·» si legge in minuscolo. */
function lowerFirst(value: string): string {
  return value.charAt(0).toLocaleLowerCase(defaultLocale) + value.slice(1);
}
