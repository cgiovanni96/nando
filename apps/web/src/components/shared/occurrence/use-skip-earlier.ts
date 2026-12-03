import { notifications } from "@mantine/notifications";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ApiError } from "@web/lib/api-error";
import { newCommandId } from "@web/lib/ids";
import { skipEarlierMutationOptions } from "@web/lib/mutations/tasks";

export type SkipEarlier = {
  skipEarlier: (item: { id: string; occurrenceId: string }) => void;
  pending: boolean;
};

/**
 * «Salta le precedenti» (ADR-0029) da un'occorrenza in ritardo: il toast dice
 * quante occorrenze sono state saltate.
 */
export function useSkipEarlier(): SkipEarlier {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const mutation = useMutation({
    ...skipEarlierMutationOptions,
    onSuccess: (body) => {
      void queryClient.invalidateQueries({ queryKey: ["tasks"] });
      const count = body.data.skippedCount;

      notifications.show({
        message:
          count === 0 ? t("task.series.nothingToSkip") : t("task.series.skippedEarlier", { count }),
        color: "gray",
        withCloseButton: false,
        p: "sm",
        radius: "sm",
      });
    },
    onError: (error) => {
      notifications.show({
        message: error instanceof ApiError ? error.message : t("task.series.skipError"),
        color: "red",
        withCloseButton: false,
        p: "sm",
        radius: "sm",
      });
    },
  });

  return {
    skipEarlier: (item) =>
      mutation.mutate({
        taskId: item.id,
        input: { commandId: newCommandId(), occurrenceId: item.occurrenceId },
      }),
    pending: mutation.isPending,
  };
}
