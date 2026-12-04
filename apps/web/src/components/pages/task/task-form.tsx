import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Flex,
  Group,
  Select,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Tooltip,
  UnstyledButton,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { notifications } from "@mantine/notifications";
import {
  IconBell,
  IconCalendarEvent,
  IconCircleDot,
  IconFolder,
  IconRepeat,
} from "@tabler/icons-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { showCompleteToast } from "@web/components/shared/occurrence/complete-toast";
import { RecurrenceDialog } from "@web/components/shared/series/recurrence-dialog";
import { ScopeDialog } from "@web/components/shared/series/scope-dialog";
import { ApiError } from "@web/lib/api-error";
import { newCommandId } from "@web/lib/ids";
import {
  cancelTaskMutationOptions,
  completeTaskMutationOptions,
  markTodoTaskMutationOptions,
  reopenTaskMutationOptions,
  skipTaskMutationOptions,
  startTaskMutationOptions,
  updateTaskMutationOptions,
} from "@web/lib/mutations/tasks";
import type { SpaceOption } from "@web/lib/queries/spaces";
import type { TaskDetail } from "@web/lib/queries/tasks";
import { draftFromRecurrence } from "@web/lib/recurrence/recurrence-draft";
import { formatRecurrenceLabel } from "@web/lib/recurrence/recurrence-label";
import { ReminderField } from "./reminder-field";
import {
  draftFromSchedule,
  draftViolation,
  scheduleFromDraft,
  type ScheduleDraft,
} from "./schedule-draft";
import { ScheduleField } from "./schedule-field";
import { STATUS_ORDER, statusCommand, type TaskStatus } from "./task-status";
import { TaskActionsMenu } from "./task-actions-menu";
import classes from "./task-page.module.css";
import { useSeriesEdit } from "./use-series-edit";

type TaskFormValues = {
  title: string;
  spaceId: string | null;
  schedule: ScheduleDraft;
};

type TaskFormProps = {
  task: TaskDetail;
  spaces: SpaceOption[];
  readOnly: boolean;
  late: boolean;
};

export function TaskForm({ task, spaces, readOnly, late }: TaskFormProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const commandId = useRef<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const isSeries = task.recurrenceRule !== null;
  const series = useSeriesEdit(task, () => {
    commandId.current = null;
  });

  const form = useForm<TaskFormValues>({
    mode: "uncontrolled",
    initialValues: {
      title: task.title,
      spaceId: task.spaceId,
      schedule: draftFromSchedule(task.schedule, task.timeZone),
    },
    validate: {
      title: (value) => (value.trim() ? null : t("task.form.emptyTitle")),
      schedule: (value) =>
        draftViolation(value) === "endBeforeStart"
          ? t("task.due.endBeforeStart")
          : isSeries && scheduleFromDraft(value, task.timeZone) === null
            ? t("task.due.seriesRequired")
            : null,
    },
    onValuesChange: () => {
      commandId.current = null;
      setConflict(false);
    },
  });

  function invalidateTask() {
    void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    void queryClient.invalidateQueries({ queryKey: ["inbox"] });
  }

  function refresh(successMessage: string) {
    return {
      onSuccess: () => {
        invalidateTask();
        notifications.show({
          message: successMessage,
          color: "gray",
          withCloseButton: false,
          p: "sm",
          radius: "sm",
        });
      },
      onError: (error: Error) => {
        notifications.show({
          message: error instanceof ApiError ? error.message : t("task.form.error"),
          color: "red",
          withCloseButton: false,
          p: "sm",
          radius: "sm",
        });
      },
    };
  }

  const update = useMutation({
    ...updateTaskMutationOptions,
    onSuccess: () => {
      commandId.current = null;
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      void queryClient.invalidateQueries({ queryKey: ["inbox"] });
      notifications.show({
        message: t("task.form.saved"),
        color: "gray",
        withCloseButton: false,
        p: "sm",
        radius: "sm",
      });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "version_conflict") {
        setConflict(true);
        return;
      }

      notifications.show({
        message: error instanceof ApiError ? error.message : t("task.form.error"),
        color: "red",
        withCloseButton: false,
        p: "sm",
        radius: "sm",
      });
    },
  });

  const reopen = useMutation({
    ...reopenTaskMutationOptions,
    ...refresh(t("task.actions.reopened")),
  });
  const complete = useMutation({
    ...completeTaskMutationOptions,
    // Il toast di successo è proprio: porta «Annulla». L'errore è quello comune.
    onError: refresh(t("task.actions.completed")).onError,
    onSuccess: () => {
      invalidateTask();
      // «Annulla» è una rettifica (ADR-0004): riapre allo stato di prima.
      const previous = task.status === "in_progress" ? "in_progress" : "open";
      const id = showCompleteToast(() => {
        notifications.hide(id);
        reopen.mutate({
          taskId: task.id,
          input: { ...occurrenceInput(), to: previous },
        });
      });
    },
  });
  const start = useMutation({ ...startTaskMutationOptions, ...refresh(t("task.actions.started")) });
  const markTodo = useMutation({
    ...markTodoTaskMutationOptions,
    ...refresh(t("task.actions.todo")),
  });
  const skip = useMutation({ ...skipTaskMutationOptions, ...refresh(t("task.actions.skipped")) });
  const cancel = useMutation({
    ...cancelTaskMutationOptions,
    ...refresh(t("task.actions.cancelled")),
  });

  const statusPending = [complete, start, markTodo, skip, cancel, reopen].some(
    (mutation) => mutation.isPending,
  );
  const closedForGood = task.status === "skipped" || task.status === "cancelled";
  const statusLocked = readOnly || closedForGood || form.isDirty();

  const statusData = STATUS_ORDER.map((value) => ({
    value,
    label: t(`task.status.${value}`),
    disabled: value !== task.status && statusCommand(task.status, value) === null,
  }));

  /** Ogni comando di stato indirizza l'occorrenza mostrata. */
  function occurrenceInput() {
    return { commandId: newCommandId(), occurrenceId: task.occurrenceId };
  }

  function completeTask() {
    complete.mutate({ taskId: task.id, input: occurrenceInput() });
  }

  function skipTask() {
    skip.mutate({ taskId: task.id, input: occurrenceInput() });
  }

  function changeStatus(value: string | null) {
    if (!value) return;
    const command = statusCommand(task.status, value as TaskStatus);
    if (!command) return;

    const taskId = task.id;
    const input = occurrenceInput();
    switch (command.kind) {
      case "start":
        return start.mutate({ taskId, input });
      case "todo":
        return markTodo.mutate({ taskId, input });
      case "complete":
        return completeTask();
      case "skip":
        return skip.mutate({ taskId, input });
      case "cancel":
        return cancel.mutate({ taskId, input });
      case "reopen":
        return reopen.mutate({ taskId, input: { ...input, to: command.to } });
    }
  }

  function toggleCompleted(checked: boolean) {
    changeStatus(checked ? "completed" : "open");
  }

  function persist() {
    if (readOnly || update.isPending || !form.isDirty()) return;

    // Stesso commandId finché il payload non cambia: un retry non salva due volte.
    const id = commandId.current ?? newCommandId();
    commandId.current = id;
    const values = form.getValues();
    const schedule = scheduleFromDraft(values.schedule, task.timeZone);

    // L'orario di una serie si cambia con lo scope (ADR-0029): il dialog chiede
    // quale, e titolo e Space cambiati si salvano prima con update.
    if (isSeries && schedule !== null && form.isDirty("schedule")) {
      const contentDirty = form.isDirty("title") || form.isDirty("spaceId");
      series.requestSchedule(
        schedule,
        contentDirty ? { title: values.title.trim(), spaceId: values.spaceId } : null,
      );
      return;
    }

    update.mutate({
      taskId: task.id,
      input: {
        commandId: id,
        occurrenceId: task.occurrenceId,
        expectedVersion: task.version,
        title: values.title.trim(),
        spaceId: values.spaceId,
        schedule: scheduleFromDraft(values.schedule, task.timeZone),
      },
    });
  }

  function save() {
    if (readOnly || update.isPending || !form.isDirty()) return;
    if (form.validate().hasErrors) return;
    persist();
  }

  // `form.onSubmit` non è usato: il lint React segnala l'accesso al ref dentro
  // la callback. La validazione resta in `save()`, quindi il comportamento è lo stesso.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save();
  }

  const disabled = readOnly || update.isPending || series.pending;
  const scheduleDraft = draftFromSchedule(task.schedule, task.timeZone);
  const startDate = scheduleDraft.start?.date ?? scheduleDraft.end?.date ?? null;
  const ruleLabel = formatRecurrenceLabel(t, task.recurrence?.label ?? null);
  const ruleLocked = disabled || form.isDirty() || task.deletedAt !== null;

  const statusSelect = (
    <Select
      value={task.status}
      onChange={changeStatus}
      data={statusData}
      allowDeselect={false}
      disabled={statusLocked || statusPending}
      aria-label={t("task.properties.status")}
      classNames={{ input: `${classes.propertyInput} ${classes.statusInput}` }}
      size="sm"
      w={130}
    />
  );

  return (
    <form onSubmit={submit} aria-label={t("task.form.ariaLabel")}>
      <Stack gap="lg">
        <Stack gap="sm">
          <Group justify="space-between" align="center" gap="md" wrap="nowrap">
            <Checkbox
              size="md"
              radius="xl"
              checked={task.status === "completed"}
              onChange={(event) => toggleCompleted(event.currentTarget.checked)}
              disabled={statusLocked || statusPending}
              aria-label={t("task.actions.complete")}
            />
            <TextInput
              key={form.key("title")}
              {...form.getInputProps("title")}
              variant="unstyled"
              className={classes.titleField}
              classNames={{ input: classes.titleInput }}
              data-completed={task.status === "completed" ? "true" : undefined}
              aria-label={t("task.form.title")}
              placeholder={t("task.form.titlePlaceholder")}
              disabled={disabled}
            />

            <TaskActionsMenu
              task={task}
              readOnly={readOnly}
              isDirty={form.isDirty()}
              isSaving={update.isPending}
              isCompleting={complete.isPending}
              statusPending={statusPending}
              onSave={save}
              onDiscard={() => form.reset()}
              onComplete={completeTask}
              onSkip={skipTask}
            />
          </Group>

          {late || (form.isDirty() && !readOnly) ? (
            <Group gap="xs">
              {late ? (
                <Badge variant="light" color="gray">
                  {t("task.status.late")}
                </Badge>
              ) : null}
              {form.isDirty() && !readOnly ? (
                <Text size="xs" c="dimmed">
                  {t("task.form.unsaved")}
                </Text>
              ) : null}
            </Group>
          ) : null}
        </Stack>

        <Flex direction="column" gap={4} className={classes.properties}>
          <PropertyRow
            icon={<IconCircleDot size={16} stroke={1.6} />}
            label={t("task.properties.status")}
          >
            {form.isDirty() ? (
              <Tooltip label={t("task.form.statusLocked")}>
                <span className={classes.statusTooltip}>{statusSelect}</span>
              </Tooltip>
            ) : (
              statusSelect
            )}
          </PropertyRow>

          <PropertyRow
            icon={<IconCalendarEvent size={16} stroke={1.6} />}
            label={t("task.properties.dueAt")}
          >
            <ScheduleField
              key={form.key("schedule")}
              timeZone={task.timeZone}
              {...form.getInputProps("schedule")}
              disabled={disabled}
            />
          </PropertyRow>

          <PropertyRow
            icon={<IconRepeat size={16} stroke={1.6} />}
            label={t("task.properties.repeats")}
          >
            <Group gap="xs" wrap="nowrap">
              <UnstyledButton
                type="button"
                onClick={series.openRule}
                disabled={ruleLocked}
                className={classes.ruleButton}
              >
                {ruleLabel}
              </UnstyledButton>
              {task.isException ? (
                <Tooltip label={t("task.series.exceptionHint")}>
                  <Badge variant="light" size="xs" color="gray">
                    {t("task.series.exception")}
                  </Badge>
                </Tooltip>
              ) : null}
            </Group>
          </PropertyRow>

          {task.schedule === null ? null : (
            <PropertyRow
              icon={<IconBell size={16} stroke={1.6} />}
              label={t("task.properties.reminder")}
            >
              <ReminderField task={{ ...task, schedule: task.schedule }} disabled={ruleLocked} />
            </PropertyRow>
          )}

          <PropertyRow
            icon={<IconFolder size={16} stroke={1.6} />}
            label={t("task.properties.space")}
          >
            <Select
              key={form.key("spaceId")}
              {...form.getInputProps("spaceId")}
              variant="unstyled"
              classNames={{ input: classes.propertyInput }}
              data={spaces}
              placeholder={t("task.form.inbox")}
              aria-label={t("task.properties.space")}
              nothingFoundMessage={t("task.form.noSpaces")}
              clearable
              searchable
              disabled={disabled}
              size="sm"
            />
          </PropertyRow>
        </Flex>

        {conflict ? (
          <Alert color="yellow" variant="light" title={t("task.form.conflict.title")}>
            <Stack gap="sm">
              <Text size="sm">{t("task.form.conflict.description")}</Text>
              <Group>
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => {
                    setConflict(false);
                    void queryClient.invalidateQueries({
                      queryKey: ["tasks", "detail", task.id],
                    });
                  }}
                >
                  {t("task.form.conflict.reload")}
                </Button>
              </Group>
            </Stack>
          </Alert>
        ) : null}
      </Stack>

      <RecurrenceDialog
        opened={series.ruleOpened}
        initial={draftFromRecurrence(task.recurrence, startDate)}
        startDate={startDate}
        isSeries={isSeries}
        pending={series.pending}
        onClose={series.closeRule}
        onSave={series.saveRule}
      />

      <ScopeDialog
        title={series.scope === null ? null : task.title}
        change={series.scope?.change ?? "schedule"}
        firstOccurrence={series.scope?.firstOccurrence ?? false}
        pending={series.pending}
        onCancel={series.cancelScope}
        onApply={series.applyScope}
      />
    </form>
  );
}

type PropertyRowProps = {
  icon: ReactNode;
  label: string;
  children: ReactNode;
};

/** Riga proprietà del mock: icona + label a larghezza fissa, valore trasparente. */
function PropertyRow({ icon, label, children }: PropertyRowProps) {
  return (
    <Flex align="center" gap="md" className={classes.propertyRow}>
      <Flex align="center" gap={8} className={classes.propertyLabel}>
        <ThemeIcon variant="transparent" size={16} color="gray" aria-hidden>
          {icon}
        </ThemeIcon>
        <Text size="sm" c="dimmed" lineClamp={1}>
          {label}
        </Text>
      </Flex>
      <Flex align="center" className={classes.propertyValue}>
        {children}
      </Flex>
    </Flex>
  );
}
