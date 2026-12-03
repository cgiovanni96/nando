import { Button, Group, Modal, Radio, Stack, Text, VisuallyHidden } from "@mantine/core";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { RescheduleTaskInput } from "@web/lib/mutations/tasks";

export type SeriesScope = RescheduleTaskInput["scope"];

/**
 * Cosa cambia: `schedule` è una modifica di data o orario, `rule` una modifica
 * della regola. Preselezione da ADR-0029: «Solo questa» per una data, «Questa
 * e le future» per una regola.
 */
export type ScopeChange = "schedule" | "rule";

/** Scope offerti: sulla prima occorrenza lo split vale come «Tutta la serie». */
export function scopeOptions(change: ScopeChange, firstOccurrence: boolean): SeriesScope[] {
  if (change === "rule") return firstOccurrence ? ["series"] : ["following", "series"];
  return firstOccurrence ? ["occurrence", "series"] : ["occurrence", "following", "series"];
}

type ScopeDialogProps = {
  /** Titolo del task: `null` chiude il dialog. */
  title: string | null;
  change: ScopeChange;
  firstOccurrence: boolean;
  pending?: boolean;
  onCancel: () => void;
  onApply: (scope: SeriesScope) => void;
};

export function ScopeDialog({
  title,
  change,
  firstOccurrence,
  pending = false,
  onCancel,
  onApply,
}: ScopeDialogProps) {
  const { t } = useTranslation();
  const options = scopeOptions(change, firstOccurrence);
  const preselected = options[0] ?? "series";
  const [choice, setChoice] = useState<SeriesScope>(preselected);
  const [shownFor, setShownFor] = useState<string | null>(title);

  // Ogni apertura riparte dalla preselezione: lo stato non resta dal giro prima.
  if (title !== shownFor) {
    setShownFor(title);
    setChoice(preselected);
  }

  return (
    <Modal
      opened={title !== null}
      onClose={onCancel}
      title={title === null ? "" : t("task.scope.title", { title })}
      centered
    >
      <Stack gap="md">
        <Radio.Group
          value={options.includes(choice) ? choice : preselected}
          onChange={(value) => setChoice(value as SeriesScope)}
          label={<VisuallyHidden>{t("task.scope.legend")}</VisuallyHidden>}
        >
          <Stack gap="xs">
            {options.map((scope) => (
              <Radio.Card key={scope} value={scope} p="sm" radius="md">
                <Group wrap="nowrap" align="flex-start" gap="sm">
                  <Radio.Indicator mt={2} />
                  <Stack gap={2}>
                    <Text size="sm" fw={600}>
                      {t(`task.scope.${scope}.label`)}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {t(`task.scope.${scope}.description`)}
                    </Text>
                  </Stack>
                </Group>
              </Radio.Card>
            ))}
          </Stack>
        </Radio.Group>

        {firstOccurrence && change === "schedule" ? (
          <Text size="xs" c="dimmed">
            {t("task.scope.firstOccurrence")}
          </Text>
        ) : null}

        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onCancel}>
            {t("task.scope.cancel")}
          </Button>
          <Button
            loading={pending}
            onClick={() => onApply(options.includes(choice) ? choice : preselected)}
          >
            {t("task.scope.apply")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
