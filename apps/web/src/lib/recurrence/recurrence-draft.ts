import type { TaskItem } from "@web/lib/queries/tasks";

/** La regola come la legge il server, con l'etichetta (NAS-162). */
export type Recurrence = NonNullable<TaskItem["recurrence"]>;

export type RecurrenceFrequency = Recurrence["freq"];

export type Weekday = Recurrence["byWeekday"][number];

export type RecurrenceLabelPart = Recurrence["label"][number];

/** Giorni della settimana del sottoinsieme RRULE, da lunedì a domenica. */
export const WEEKDAYS: readonly Weekday[] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

export const RECURRENCE_FREQUENCIES: readonly RecurrenceFrequency[] = [
  "daily",
  "weekly",
  "monthly",
  "yearly",
];

export type RecurrenceEndKind = "never" | "count" | "until";

/**
 * Bozza dell'editor della ricorrenza: `none` è «Non si ripete». Conteggio e
 * data di fine restano anche quando la fine scelta è un'altra, così cambiare
 * idea non perde il valore.
 */
export type RecurrenceDraft = {
  freq: RecurrenceFrequency | "none";
  interval: number;
  byWeekday: Weekday[];
  end: RecurrenceEndKind;
  count: number;
  until: string | null;
};

const DEFAULT_COUNT = 10;

/** Giorno della settimana di una data `YYYY-MM-DD`, in UTC per non spostarla. */
export function weekdayOf(date: string): Weekday {
  const index = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return WEEKDAYS[index] ?? "MO";
}

/**
 * Bozza da una regola letta, o vuota. Senza giorni una regola settimanale parte
 * dal giorno di `startDate`, come fa il server con l'ancora.
 */
export function draftFromRecurrence(
  recurrence: Recurrence | null,
  startDate: string | null,
): RecurrenceDraft {
  const anchorDays = startDate === null ? [] : [weekdayOf(startDate)];

  if (recurrence === null) {
    return {
      freq: "none",
      interval: 1,
      byWeekday: anchorDays,
      end: "never",
      count: DEFAULT_COUNT,
      until: null,
    };
  }

  const end = recurrence.end;

  return {
    freq: recurrence.freq,
    interval: recurrence.interval,
    byWeekday:
      recurrence.freq === "weekly" && recurrence.byWeekday.length === 0
        ? anchorDays
        : [...recurrence.byWeekday],
    end: end === null ? "never" : end.kind === "count" ? "count" : "until",
    count: end?.kind === "count" ? end.count : DEFAULT_COUNT,
    until: end === null || end.kind === "count" ? null : end.until.slice(0, 10),
  };
}

/** Giorni scelti in ordine da lunedì, senza duplicati. */
function orderedWeekdays(days: readonly Weekday[]): Weekday[] {
  return WEEKDAYS.filter((day) => days.includes(day));
}

/**
 * RRULE del sottoinsieme (ADR-0029) dalla bozza: `null` per «Non si ripete».
 * Il server la valida e la rimette in forma canonica.
 */
export function serializeRecurrence(draft: RecurrenceDraft): string | null {
  if (draft.freq === "none") return null;

  const parts = [`FREQ=${draft.freq.toUpperCase()}`];

  if (draft.interval > 1) parts.push(`INTERVAL=${draft.interval}`);

  if (draft.freq === "weekly" && draft.byWeekday.length > 0) {
    parts.push(`BYDAY=${orderedWeekdays(draft.byWeekday).join(",")}`);
  }

  if (draft.end === "count") parts.push(`COUNT=${draft.count}`);
  if (draft.end === "until" && draft.until !== null) {
    parts.push(`UNTIL=${draft.until.replaceAll("-", "")}`);
  }

  return parts.join(";");
}

/**
 * Etichetta della bozza nelle stesse parti che il server compone per una
 * regola salvata: serve prima che la regola esista, per la cattura.
 */
export function draftLabelParts(draft: RecurrenceDraft): RecurrenceLabelPart[] {
  if (draft.freq === "none") return [];

  const parts: RecurrenceLabelPart[] = [
    { key: `task.recurrence.frequency.${draft.freq}`, params: { count: draft.interval } },
  ];

  if (draft.freq === "weekly") {
    for (const day of orderedWeekdays(draft.byWeekday)) {
      parts.push({ key: `task.recurrence.weekday.${day.toLowerCase()}`, params: {} });
    }
  }

  if (draft.end === "count") {
    parts.push({ key: "task.recurrence.end.count", params: { count: draft.count } });
  } else if (draft.end === "until" && draft.until !== null) {
    parts.push({ key: "task.recurrence.end.untilDate", params: { date: draft.until } });
  }

  return parts;
}

/**
 * Una regola mensile o annuale ancorata al 29, 30 o 31 cade, nei mesi che non
 * hanno quel giorno, sull'ultimo giorno del mese (ADR-0029).
 */
export function fallsOnMonthEnd(draft: RecurrenceDraft, startDate: string | null): boolean {
  if (startDate === null) return false;
  if (draft.freq !== "monthly" && draft.freq !== "yearly") return false;

  return Number(startDate.slice(8, 10)) >= 29;
}

/** Problemi che impediscono di salvare la bozza; `null` se si può salvare. */
export function draftViolation(
  draft: RecurrenceDraft,
  hasSchedule: boolean,
): "needsSchedule" | "noWeekday" | "noUntil" | null {
  if (draft.freq === "none") return null;
  if (!hasSchedule) return "needsSchedule";
  if (draft.freq === "weekly" && draft.byWeekday.length === 0) return "noWeekday";
  if (draft.end === "until" && draft.until === null) return "noUntil";
  return null;
}
