import { notifications } from "@mantine/notifications";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { ScopeChange, SeriesScope } from "@web/components/shared/series/scope-dialog";
import { ApiError } from "@web/lib/api-error";
import type { ScheduleInput } from "@web/lib/calendar/schedule-move";
import { newCommandId } from "@web/lib/ids";
import {
  removeTaskRecurrenceMutationOptions,
  rescheduleTaskMutationOptions,
  setTaskRecurrenceMutationOptions,
  updateTask,
} from "@web/lib/mutations/tasks";
import type { TaskDetail } from "@web/lib/queries/tasks";
import { serializeRecurrence, type RecurrenceDraft } from "@web/lib/recurrence/recurrence-draft";

/** Titolo e Space da salvare prima dello Schedule: valgono per tutta la serie. */
type ContentChange = { title: string; spaceId: string | null };

/** Modifica in attesa dello scope. */
type PendingScope =
  | { change: "schedule"; schedule: ScheduleInput; content: ContentChange | null }
  | { change: "rule"; rule: string };

export type SeriesEdit = {
  /** Dialog della regola. */
  ruleOpened: boolean;
  openRule: () => void;
  closeRule: () => void;
  saveRule: (draft: RecurrenceDraft) => void;
  /** Dialog dello scope: `null` quando chiuso. */
  scope: { change: ScopeChange; firstOccurrence: boolean } | null;
  cancelScope: () => void;
  applyScope: (scope: SeriesScope) => void;
  /** Chiede lo scope per un nuovo Schedule; titolo e Space cambiati si salvano prima. */
  requestSchedule: (schedule: ScheduleInput, content: ContentChange | null) => void;
  pending: boolean;
};

function notify(message: string, color = "gray") {
  notifications.show({ message, color, withCloseButton: false, p: "sm", radius: "sm" });
}

/** Lo Schedule dell'occorrenza come input di un comando: senza la timezone. */
function scheduleInput(schedule: NonNullable<TaskDetail["schedule"]>): ScheduleInput {
  return schedule.allDay
    ? { allDay: true, from: schedule.from, to: schedule.to }
    : { allDay: false, from: schedule.from, to: schedule.to };
}

/**
 * Modifiche di una serie dalla pagina task (ADR-0029): aggiungere, cambiare e
 * togliere la regola, e cambiare lo Schedule di un'occorrenza con lo scope.
 * Una risposta su un'altra occorrenza o su un Task nuovo (split) porta la
 * pagina lì.
 */
export function useSeriesEdit(task: TaskDetail, onSaved: () => void): SeriesEdit {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [ruleOpened, setRuleOpened] = useState(false);
  const [pendingScope, setPendingScope] = useState<PendingScope | null>(null);
  const [contentPending, setContentPending] = useState(false);

  function notifyError(error: Error) {
    notify(error instanceof ApiError ? error.message : t("task.series.error"), "red");
  }

  function settle(next: { id: string; occurrenceId: string }, message: string) {
    void queryClient.invalidateQueries({ queryKey: ["tasks"] });
    void queryClient.invalidateQueries({ queryKey: ["inbox"] });
    onSaved();
    notify(message);

    if (next.id !== task.id || next.occurrenceId !== task.occurrenceId) {
      void navigate({
        to: "/tasks/$taskId",
        params: { taskId: next.id },
        search: { occurrence: next.occurrenceId },
        replace: true,
      });
    }
  }

  const setRecurrence = useMutation({
    ...setTaskRecurrenceMutationOptions,
    onSuccess: (body) => {
      setRuleOpened(false);
      settle(body.data, t("task.series.created"));
    },
    onError: notifyError,
  });

  const removeRecurrence = useMutation({
    ...removeTaskRecurrenceMutationOptions,
    onSuccess: (body) => {
      setRuleOpened(false);
      settle(body.data, t("task.series.ruleRemoved"));
    },
    onError: notifyError,
  });

  const reschedule = useMutation({
    ...rescheduleTaskMutationOptions,
    onError: notifyError,
  });

  function runReschedule(input: {
    scope: SeriesScope;
    schedule: ScheduleInput;
    rule: string | null;
    expectedVersion: number;
  }) {
    reschedule.mutate(
      {
        taskId: task.id,
        input: {
          commandId: newCommandId(),
          occurrenceId: task.occurrenceId,
          expectedVersion: input.expectedVersion,
          scope: input.scope,
          schedule: input.schedule,
          recurrenceRule: input.rule,
        },
      },
      {
        onSuccess: (body) => {
          setPendingScope(null);
          setRuleOpened(false);
          const message =
            input.scope === "occurrence"
              ? t("task.series.moved")
              : input.scope === "following"
                ? t("task.series.split")
                : t("task.series.updated");
          settle(body.data, message);
        },
      },
    );
  }

  function saveRule(draft: RecurrenceDraft) {
    const rule = serializeRecurrence(draft);
    const isSeries = task.recurrenceRule !== null;

    if (!isSeries) {
      if (rule === null) {
        setRuleOpened(false);
        return;
      }
      setRecurrence.mutate({
        taskId: task.id,
        input: { commandId: newCommandId(), recurrenceRule: rule },
      });
      return;
    }

    if (rule === null) {
      removeRecurrence.mutate({ taskId: task.id, input: { commandId: newCommandId() } });
      return;
    }

    if (rule === task.recurrenceRule || task.schedule === null) {
      setRuleOpened(false);
      return;
    }

    // Dalla prima occorrenza la regola vale per tutta la serie, senza chiedere.
    if (task.isFirstOccurrence) {
      runReschedule({
        scope: "series",
        schedule: scheduleInput(task.schedule),
        rule,
        expectedVersion: task.version,
      });
      return;
    }

    setRuleOpened(false);
    setPendingScope({ change: "rule", rule });
  }

  async function applyScope(scope: SeriesScope) {
    if (pendingScope === null || task.schedule === null) return;

    if (pendingScope.change === "rule") {
      runReschedule({
        scope,
        schedule: scheduleInput(task.schedule),
        rule: pendingScope.rule,
        expectedVersion: task.version,
      });
      return;
    }

    let expectedVersion = task.version;
    const content = pendingScope.content;

    // Titolo e Space stanno sul Task e passano da update, con lo Schedule di
    // prima; lo Schedule nuovo segue con lo scope, sulla versione aggiornata.
    if (content !== null) {
      setContentPending(true);
      try {
        const body = await updateTask({
          taskId: task.id,
          input: {
            commandId: newCommandId(),
            occurrenceId: task.occurrenceId,
            expectedVersion,
            title: content.title,
            spaceId: content.spaceId,
            schedule: scheduleInput(task.schedule),
          },
        });
        expectedVersion = body.data.version;
      } catch (error) {
        notifyError(error instanceof Error ? error : new Error(String(error)));
        return;
      } finally {
        setContentPending(false);
      }
    }

    runReschedule({ scope, schedule: pendingScope.schedule, rule: null, expectedVersion });
  }

  return {
    ruleOpened,
    openRule: () => setRuleOpened(true),
    closeRule: () => setRuleOpened(false),
    saveRule,
    scope:
      pendingScope === null
        ? null
        : { change: pendingScope.change, firstOccurrence: task.isFirstOccurrence },
    cancelScope: () => setPendingScope(null),
    applyScope: (scope) => void applyScope(scope),
    requestSchedule: (schedule, content) =>
      setPendingScope({ change: "schedule", schedule, content }),
    pending:
      setRecurrence.isPending ||
      removeRecurrence.isPending ||
      reschedule.isPending ||
      contentPending,
  };
}
