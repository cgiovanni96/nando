import { Badge, ThemeIcon, Tooltip } from "@mantine/core";
import { IconRepeat } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";

import type { TaskItem } from "@web/lib/queries/tasks";
import { formatRecurrenceLabel } from "@web/lib/recurrence/recurrence-label";

type SeriesMarkProps = {
  item: Pick<TaskItem, "recurrence" | "isException">;
  /** Senza il badge «Modificata»: per le voci strette del calendario. */
  compact?: boolean;
};

/**
 * Icona della ricorrenza con la regola nel tooltip e, su un'Exception, il
 * badge «Modificata» (ADR-0029). Un task una tantum non mostra nulla.
 */
export function SeriesMark({ item, compact = false }: SeriesMarkProps) {
  const { t } = useTranslation();

  if (item.recurrence === null && !item.isException) return null;

  const rule = formatRecurrenceLabel(t, item.recurrence?.label ?? null);

  return (
    <>
      {item.recurrence === null ? null : (
        <Tooltip label={rule} withArrow>
          <ThemeIcon
            variant="transparent"
            color="gray"
            size={16}
            role="img"
            aria-label={t("task.series.icon", { rule })}
          >
            <IconRepeat size={14} stroke={1.6} />
          </ThemeIcon>
        </Tooltip>
      )}
      {item.isException && !compact ? (
        <Tooltip label={t("task.series.exceptionHint")} withArrow>
          <Badge variant="light" size="xs" color="gray">
            {t("task.series.exception")}
          </Badge>
        </Tooltip>
      ) : null}
    </>
  );
}
