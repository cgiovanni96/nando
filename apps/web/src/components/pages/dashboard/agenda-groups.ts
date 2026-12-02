import { addDays } from "@web/lib/local-date";
import type { AgendaItem } from "@web/lib/queries/agenda";

/** Righe visibili nel tab Oggi prima di «Mostra tutte». */
export const TODAY_VISIBLE_ROWS = 7;

/** Giorni mostrati nel tab «Prossimi 7 giorni»: da domani a `today + 6`. */
export const NEXT_DAYS = 6;

/** Scadenza più vicina prima, poi gli orari prima delle giornate intere. */
export function compareAgendaItems(a: AgendaItem, b: AgendaItem): number {
  if (a.dueDate !== b.dueDate) {
    return a.dueDate < b.dueDate ? -1 : 1;
  }

  if (a.schedule.allDay !== b.schedule.allDay) {
    return a.schedule.allDay ? 1 : -1;
  }

  if (a.schedule.to !== b.schedule.to) {
    return a.schedule.to < b.schedule.to ? -1 : 1;
  }

  return a.title.localeCompare(b.title);
}

export type TodayGroupKey = "overdue" | "current" | "dueToday";

/**
 * Riga di Oggi: l'occorrenza e, sull'ultimo ritardo di una serie, quante
 * occorrenze `open` precedenti della stessa serie raccoglie (ADR-0029).
 */
export type TodayEntry = { item: AgendaItem; earlier: number };

/** `total` è la dimensione intera del gruppo, anche quando `items` è tagliato. */
export type TodayGroup = { key: TodayGroupKey; total: number; items: TodayEntry[] };

const TODAY_GROUP_KEYS: readonly TodayGroupKey[] = ["overdue", "current", "dueToday"];

function todayGroupKeyOf(item: AgendaItem, today: string): TodayGroupKey | null {
  if (item.temporalState === "overdue") {
    return "overdue";
  }

  if (item.temporalState === "current") {
    return "current";
  }

  if (item.dueDate === today) {
    return "dueToday";
  }

  return null;
}

/**
 * I ritardi `open` della stessa serie diventano una riga: la più recente, con
 * il conteggio delle precedenti. Le `in_progress` restano righe proprie, perché
 * «Salta le precedenti» non le tocca. L'ordine in ingresso è conservato.
 */
export function collapseSeries(items: AgendaItem[]): TodayEntry[] {
  const latest = new Map<string, AgendaItem>();
  const counts = new Map<string, number>();

  for (const item of items) {
    if (item.status !== "open") continue;

    counts.set(item.seriesId, (counts.get(item.seriesId) ?? 0) + 1);
    const current = latest.get(item.seriesId);
    if (current === undefined || compareAgendaItems(current, item) < 0) {
      latest.set(item.seriesId, item);
    }
  }

  return items.flatMap((item) => {
    if (item.status !== "open") return [{ item, earlier: 0 }];
    if (latest.get(item.seriesId) !== item) return [];
    return [{ item, earlier: (counts.get(item.seriesId) ?? 1) - 1 }];
  });
}

/**
 * Tab Oggi: ritardi, in svolgimento e scadenze di oggi, sempre nell'ordine dei
 * tre gruppi. I ritardi di una serie stanno in una riga. Tutto il resto resta
 * fuori.
 */
export function groupToday(
  items: AgendaItem[],
  today: string,
): { groups: TodayGroup[]; total: number } {
  const groups: TodayGroup[] = TODAY_GROUP_KEYS.map((key) => {
    const sorted = items
      .filter((item) => todayGroupKeyOf(item, today) === key)
      .toSorted(compareAgendaItems);
    const entries =
      key === "overdue" ? collapseSeries(sorted) : sorted.map((item) => ({ item, earlier: 0 }));

    return { key, total: entries.length, items: entries };
  });

  const total = groups.reduce((sum, group) => sum + group.total, 0);

  return { groups, total };
}

/**
 * Taglia le righe visibili di Oggi: il budget scende di gruppo in gruppo e un
 * gruppo rimasto vuoto sparisce.
 */
export function limitGroups(groups: TodayGroup[], limit: number | null): TodayGroup[] {
  if (limit === null) {
    return groups.filter((group) => group.total > 0);
  }

  const limited: TodayGroup[] = [];
  let budget = limit;

  for (const group of groups) {
    if (budget <= 0) {
      break;
    }

    const items = group.items.slice(0, budget);
    budget -= items.length;

    if (items.length > 0) {
      limited.push({ ...group, items });
    }
  }

  return limited;
}

export type DayEntry = { item: AgendaItem; starts: boolean };

export type AgendaDay = { date: string; entries: DayEntry[] };

/**
 * Tab «Prossimi 7 giorni»: i giorni della finestra ci sono sempre, anche
 * vuoti. Un intervallo compare il giorno in cui inizia (`starts: true`) e il
 * giorno in cui scade.
 */
export function groupNextDays(
  items: AgendaItem[],
  today: string,
): { days: AgendaDay[]; total: number } {
  const days: AgendaDay[] = [];

  for (let offset = 1; offset <= NEXT_DAYS; offset += 1) {
    const date = addDays(today, offset);
    const entries: DayEntry[] = [];

    for (const item of items) {
      if (item.startDate !== null && item.startDate !== item.dueDate && item.startDate === date) {
        entries.push({ item, starts: true });
      }

      if (item.dueDate === date) {
        entries.push({ item, starts: false });
      }
    }

    days.push({ date, entries: entries.toSorted((a, b) => compareAgendaItems(a.item, b.item)) });
  }

  const total = days.reduce((sum, day) => sum + day.entries.length, 0);

  return { days, total };
}
