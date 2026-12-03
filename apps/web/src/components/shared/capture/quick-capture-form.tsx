import { Box, Button, Grid, Group, Select, Stack, Text, TextInput } from "@mantine/core";
import { DateInput } from "@mantine/dates";
import { IconPlus, IconRepeat } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { RecurrenceDialog } from "@web/components/shared/series/recurrence-dialog";
import { draftFromRecurrence, draftLabelParts } from "@web/lib/recurrence/recurrence-draft";
import { formatRecurrenceLabel } from "@web/lib/recurrence/recurrence-label";

import { useQuickCapture } from "./use-quick-capture";

type QuickCaptureFormProps = {
  layout?: "wide" | "compact";
  autoFocus?: boolean;
  onCreated?: () => void;
};

export function QuickCaptureForm({
  layout = "wide",
  autoFocus = false,
  onCreated,
}: QuickCaptureFormProps) {
  const { t } = useTranslation();
  const titleRef = useRef<HTMLInputElement>(null);
  const { form, spaces, createTask, submit } = useQuickCapture({ onCreated });
  const [ruleOpened, setRuleOpened] = useState(false);
  const { dueDate, recurrence } = form.values;

  useEffect(() => {
    if (!autoFocus) return;

    // Il focus trap della modale parte prima di questo effetto: il frame
    // successivo riporta il cursore sul titolo del task.
    const frame = requestAnimationFrame(() => titleRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);

  const titleInput = (
    <TextInput
      {...form.getInputProps("title")}
      ref={titleRef}
      placeholder={t("capture.titlePlaceholder")}
      aria-label={t("capture.titleLabel")}
      leftSection={<IconPlus size={16} stroke={1.6} />}
      disabled={createTask.isPending}
      autoFocus={autoFocus}
    />
  );

  const spaceSelect = (
    <Select
      {...form.getInputProps("spaceId")}
      data={spaces.data ?? []}
      placeholder={t("capture.spacePlaceholder")}
      aria-label={t("capture.spaceLabel")}
      clearable
      searchable
      loading={spaces.isFetching}
      error={spaces.isError ? t("capture.spacesError") : undefined}
      nothingFoundMessage={t("capture.noSpaces")}
      disabled={createTask.isPending}
    />
  );

  // La scadenza è il primo giorno della serie: senza, la regola non c'è.
  const scheduleRow = (
    <Group gap="sm" wrap="nowrap">
      <DateInput
        value={dueDate}
        onChange={(value) => {
          form.setFieldValue("dueDate", value);
          if (value === null) form.setFieldValue("recurrence", null);
        }}
        valueFormat="D MMM YYYY"
        placeholder={t("capture.duePlaceholder")}
        aria-label={t("capture.dueLabel")}
        clearable
        size="xs"
        w={150}
        disabled={createTask.isPending}
      />
      <Button
        variant="subtle"
        size="xs"
        color="gray"
        leftSection={<IconRepeat size={14} stroke={1.6} />}
        disabled={dueDate === null || createTask.isPending}
        onClick={() => setRuleOpened(true)}
      >
        {formatRecurrenceLabel(t, recurrence === null ? null : draftLabelParts(recurrence))}
      </Button>
    </Group>
  );

  const submitButton = (
    <Button type="submit" variant="filled" loading={createTask.isPending}>
      {t("capture.submit")}
    </Button>
  );

  return (
    <form onSubmit={submit} aria-label={t("capture.title")}>
      <Stack gap="xs">
        {layout === "wide" ? (
          <Grid gap="xs" align="flex-end">
            <Grid.Col span={{ base: 12, sm: 6 }}>{titleInput}</Grid.Col>
            <Grid.Col span={{ base: 8, sm: 4 }}>{spaceSelect}</Grid.Col>
            <Grid.Col span={{ base: 4, sm: 2 }}>{submitButton}</Grid.Col>
            <Grid.Col span={12}>{scheduleRow}</Grid.Col>
          </Grid>
        ) : (
          <Stack gap="sm">
            {titleInput}
            {scheduleRow}
            <Group gap="sm" align="flex-end" wrap="nowrap">
              <Box flex={1}>{spaceSelect}</Box>
              {submitButton}
            </Group>
          </Stack>
        )}

        {createTask.isError ? (
          <Text size="xs" c="red" role="alert">
            {t("capture.error")}
          </Text>
        ) : null}
      </Stack>

      <RecurrenceDialog
        opened={ruleOpened}
        initial={recurrence ?? draftFromRecurrence(null, dueDate)}
        startDate={dueDate}
        isSeries={false}
        onClose={() => setRuleOpened(false)}
        onSave={(draft) => {
          form.setFieldValue("recurrence", draft.freq === "none" ? null : draft);
          setRuleOpened(false);
        }}
      />
    </form>
  );
}
