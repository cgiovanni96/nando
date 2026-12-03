import {
  Alert,
  Button,
  Chip,
  Group,
  Modal,
  NumberInput,
  Radio,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import { DateInput } from "@mantine/dates";
import { useForm } from "@mantine/form";
import { useTranslation } from "react-i18next";

import {
  RECURRENCE_FREQUENCIES,
  WEEKDAYS,
  draftViolation,
  fallsOnMonthEnd,
  type RecurrenceDraft,
  type RecurrenceEndKind,
  type Weekday,
} from "@web/lib/recurrence/recurrence-draft";

type RecurrenceDialogProps = {
  opened: boolean;
  /** Bozza di partenza: la regola corrente o quella in attesa. */
  initial: RecurrenceDraft;
  /** Primo giorno dello Schedule: decide l'avviso di fine mese. `null` senza scadenza. */
  startDate: string | null;
  /** Il task è già una serie: «Non si ripete» toglie la regola. */
  isSeries: boolean;
  pending?: boolean;
  onClose: () => void;
  onSave: (draft: RecurrenceDraft) => void;
};

const MAX_INTERVAL = 99;
const MAX_COUNT = 999;

/**
 * Editor della ricorrenza (ADR-0029): frequenza, intervallo, giorni e fine. Il
 * dialog restituisce la bozza; chi lo apre decide se crearla, cambiarla con
 * uno scope o tenerla in attesa.
 */
export function RecurrenceDialog({
  opened,
  initial,
  startDate,
  isSeries,
  pending = false,
  onClose,
  onSave,
}: RecurrenceDialogProps) {
  const { t } = useTranslation();

  return (
    <Modal opened={opened} onClose={onClose} title={t("task.recurrence.editor.title")} centered>
      {opened ? (
        <RecurrenceForm
          initial={initial}
          startDate={startDate}
          isSeries={isSeries}
          pending={pending}
          onCancel={onClose}
          onSave={onSave}
        />
      ) : null}
    </Modal>
  );
}

type RecurrenceFormProps = {
  initial: RecurrenceDraft;
  startDate: string | null;
  isSeries: boolean;
  pending: boolean;
  onCancel: () => void;
  onSave: (draft: RecurrenceDraft) => void;
};

/** Il form nasce a ogni apertura: la bozza riparte da `initial`. */
function RecurrenceForm({
  initial,
  startDate,
  isSeries,
  pending,
  onCancel,
  onSave,
}: RecurrenceFormProps) {
  const { t } = useTranslation();
  const form = useForm<RecurrenceDraft>({
    mode: "controlled",
    initialValues: initial,
    validate: {
      byWeekday: (value, values) =>
        values.freq === "weekly" && value.length === 0
          ? t("task.recurrence.editor.noWeekday")
          : null,
      until: (value, values) =>
        values.freq !== "none" && values.end === "until" && value === null
          ? t("task.recurrence.editor.noUntil")
          : null,
    },
  });

  const draft = form.values;
  const repeats = draft.freq !== "none";
  const violation = draftViolation(draft, startDate !== null);
  const monthEnd = fallsOnMonthEnd(draft, startDate);
  const removing = isSeries && !repeats;

  const frequencyData = [
    { value: "none", label: t("task.recurrence.none") },
    ...RECURRENCE_FREQUENCIES.map((freq) => ({
      value: freq,
      label: t(`task.recurrence.frequency.${freq}`, { count: 1 }),
    })),
  ];

  const submit = form.onSubmit((values) => {
    if (draftViolation(values, startDate !== null) !== null) return;
    onSave(values);
  });

  return (
    <form
      onSubmit={(event) => {
        // Il dialog vive in un portal, ma il submit risale l'albero React: senza
        // fermarlo salverebbe anche il form che lo apre (cattura, pagina task).
        event.stopPropagation();
        submit(event);
      }}
    >
      <Stack gap="md">
        <Select
          label={t("task.recurrence.editor.frequency")}
          data={frequencyData}
          allowDeselect={false}
          {...form.getInputProps("freq")}
        />

        {repeats ? (
          <Group gap="xs" align="center" wrap="nowrap">
            <Text size="sm">{t("task.recurrence.editor.every")}</Text>
            <NumberInput
              aria-label={t("task.recurrence.editor.interval")}
              min={1}
              max={MAX_INTERVAL}
              clampBehavior="strict"
              allowDecimal={false}
              allowNegative={false}
              w={80}
              {...form.getInputProps("interval")}
              onChange={(value) => form.setFieldValue("interval", Number(value) || 1)}
            />
            <Text size="sm">
              {t(`task.recurrence.unit.${draft.freq === "none" ? "daily" : draft.freq}`, {
                count: draft.interval,
              })}
            </Text>
          </Group>
        ) : null}

        {draft.freq === "weekly" ? (
          <Stack gap={6}>
            <Text size="sm" fw={500}>
              {t("task.recurrence.editor.weekdays")}
            </Text>
            <Chip.Group
              multiple
              value={draft.byWeekday}
              onChange={(value) => form.setFieldValue("byWeekday", value as Weekday[])}
            >
              <Group gap={6}>
                {WEEKDAYS.map((day) => (
                  <Chip key={day} value={day} size="sm" variant="light">
                    {t(`task.recurrence.weekday.${day.toLowerCase() as Lowercase<Weekday>}`)}
                  </Chip>
                ))}
              </Group>
            </Chip.Group>
            {form.errors.byWeekday ? (
              <Text size="xs" c="red">
                {form.errors.byWeekday}
              </Text>
            ) : null}
          </Stack>
        ) : null}

        {repeats ? (
          <Radio.Group
            label={t("task.recurrence.editor.end")}
            value={draft.end}
            onChange={(value) => form.setFieldValue("end", value as RecurrenceEndKind)}
          >
            <Stack gap="xs" mt={6}>
              <Radio value="never" label={t("task.recurrence.editor.never")} />
              <Group gap="xs" wrap="nowrap">
                <Radio value="count" label={t("task.recurrence.editor.after")} />
                <NumberInput
                  aria-label={t("task.recurrence.editor.count")}
                  min={1}
                  max={MAX_COUNT}
                  clampBehavior="strict"
                  allowDecimal={false}
                  allowNegative={false}
                  w={80}
                  size="xs"
                  disabled={draft.end !== "count"}
                  value={draft.count}
                  onChange={(value) => form.setFieldValue("count", Number(value) || 1)}
                />
                <Text size="sm">{t("task.recurrence.editor.times")}</Text>
              </Group>
              <Group gap="xs" wrap="nowrap" align="flex-start">
                <Radio value="until" label={t("task.recurrence.editor.until")} mt={6} />
                <DateInput
                  aria-label={t("task.recurrence.editor.untilDate")}
                  valueFormat="D MMM YYYY"
                  size="xs"
                  w={140}
                  clearable
                  disabled={draft.end !== "until"}
                  {...(startDate === null ? {} : { minDate: startDate })}
                  value={draft.until}
                  onChange={(value) => form.setFieldValue("until", value)}
                  error={form.errors.until}
                />
              </Group>
            </Stack>
          </Radio.Group>
        ) : null}

        {violation === "needsSchedule" ? (
          <Alert color="yellow" variant="light" p="xs">
            <Text size="sm">{t("task.recurrence.editor.needsSchedule")}</Text>
          </Alert>
        ) : null}

        {repeats && monthEnd && startDate !== null ? (
          <Alert color="gray" variant="light" p="xs">
            <Text size="sm">
              {t("task.recurrence.editor.monthEnd", { day: Number(startDate.slice(8, 10)) })}
            </Text>
          </Alert>
        ) : null}

        {removing ? (
          <Alert color="gray" variant="light" p="xs">
            <Text size="sm">{t("task.recurrence.editor.removal")}</Text>
          </Alert>
        ) : null}

        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onCancel}>
            {t("task.recurrence.editor.cancel")}
          </Button>
          <Button type="submit" loading={pending} disabled={violation === "needsSchedule"}>
            {t("task.recurrence.editor.save")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
