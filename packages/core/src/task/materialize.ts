import { eq } from "drizzle-orm";

import { scheduleColumns, scheduleFromRow } from "./mapper";
import type { TaskCommandDb, TaskEventOutbox } from "./ports";
import { parseRecurrenceRule } from "./recurrence";
import { task, taskOccurrence } from "./schema";
import { planSeriesWindow } from "./series";

/** Dipendenze del materializer: identità nuove e outbox sulla stessa connessione. */
export type MaterializeDeps = {
  ids: () => string;
  outbox: TaskEventOutbox;
};

/** Esito di una materializzazione: occorrenze create e se la regola è finita. */
export type MaterializeResult = {
  created: number;
  ended: boolean;
};

function nothing(): MaterializeResult {
  return { created: 0, ended: false };
}

/**
 * Materializza la finestra della serie sulla connessione del chiamante: legge
 * task e occorrenze, pianifica con `planSeriesWindow` e inserisce le nuove.
 *
 * È idempotente: l'inserimento ignora i conflitti su
 * `(task_id, recurrence_at)`, quindi una seconda esecuzione sulla stessa
 * finestra non crea nulla e non scrive eventi. È un no-op per un task senza
 * regola, cancellato o con la serie già finita. Gli eventi
 * `TaskOccurrenceScheduled` nascono solo per le righe davvero inserite e sulla
 * stessa `conn`, così aggregato e outbox committano insieme (ADR-0029).
 *
 * Le regole sono validate alla scrittura: una regola salvata che non si
 * interpreta è un errore interno, non un esito del comando.
 */
export async function materializeSeries(
  conn: TaskCommandDb,
  deps: MaterializeDeps,
  taskId: string,
  now: Date,
): Promise<MaterializeResult> {
  // Lock della riga: due materializzazioni concorrenti si serializzano e la
  // seconda vede le occorrenze scritte dalla prima.
  const [current] = await conn
    .select({
      id: task.id,
      seriesId: task.seriesId,
      recurrenceRule: task.recurrenceRule,
      endedAt: task.endedAt,
      deletedAt: task.deletedAt,
      timeZone: task.timeZone,
    })
    .from(task)
    .where(eq(task.id, taskId))
    .limit(1)
    .for("update");

  if (!current || current.deletedAt || current.endedAt || !current.recurrenceRule) return nothing();

  const occurrences = await conn
    .select({
      id: taskOccurrence.id,
      recurrenceAt: taskOccurrence.recurrenceAt,
      allDay: taskOccurrence.allDay,
      startDate: taskOccurrence.startDate,
      endDate: taskOccurrence.endDate,
      startAt: taskOccurrence.startAt,
      endAt: taskOccurrence.endAt,
    })
    .from(taskOccurrence)
    .where(eq(taskOccurrence.taskId, taskId));

  // L'ancora è l'occorrenza con il `recurrenceAt` più piccolo: è quella da cui
  // la regola conta e da cui il generatore ricava forma e ora.
  let anchor: {
    recurrenceAt: Date;
    allDay: boolean;
    startDate: string | null;
    endDate: string | null;
    startAt: Date | null;
    endAt: Date | null;
  } | null = null;

  const existing = new Set<number>();
  for (const occurrence of occurrences) {
    const recurrenceAt = occurrence.recurrenceAt;
    if (!recurrenceAt) continue;

    existing.add(recurrenceAt.getTime());
    if (anchor && anchor.recurrenceAt.getTime() <= recurrenceAt.getTime()) continue;

    anchor = {
      recurrenceAt,
      allDay: occurrence.allDay,
      startDate: occurrence.startDate,
      endDate: occurrence.endDate,
      startAt: occurrence.startAt,
      endAt: occurrence.endAt,
    };
  }

  if (!anchor) return nothing();

  const anchorSchedule = scheduleFromRow({
    allDay: anchor.allDay,
    startDate: anchor.startDate,
    endDate: anchor.endDate,
    startAt: anchor.startAt,
    endAt: anchor.endAt,
    timeZone: current.timeZone,
  });
  // Senza Schedule non c'è forma da replicare: la serie non ha nulla da
  // materializzare finché l'occorrenza resta senza date.
  if (!anchorSchedule) return nothing();

  const rule = parseRecurrenceRule(current.recurrenceRule);
  if (!rule.ok) {
    throw new Error(`La regola di ricorrenza salvata non è valida: ${rule.error.message}`);
  }

  const plan = planSeriesWindow({ rule: rule.value, anchor: anchorSchedule, existing, now });

  let created = 0;

  if (plan.toCreate.length > 0) {
    const inserted = await conn
      .insert(taskOccurrence)
      .values(
        plan.toCreate.map((occurrence) => ({
          id: deps.ids(),
          taskId,
          status: "open" as const,
          ...scheduleColumns(occurrence.schedule),
          recurrenceAt: occurrence.at,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoNothing({ target: [taskOccurrence.taskId, taskOccurrence.recurrenceAt] })
      .returning({
        id: taskOccurrence.id,
        allDay: taskOccurrence.allDay,
        startDate: taskOccurrence.startDate,
        endDate: taskOccurrence.endDate,
        startAt: taskOccurrence.startAt,
        endAt: taskOccurrence.endAt,
      });

    for (const row of inserted) {
      const schedule = scheduleFromRow({ ...row, timeZone: current.timeZone });
      if (!schedule) continue;

      await deps.outbox.append(conn, {
        type: "TaskOccurrenceScheduled",
        taskId,
        seriesId: current.seriesId,
        occurrenceId: row.id,
        occurredAt: now,
        schedule,
      });
    }

    created = inserted.length;
  }

  if (plan.ended) {
    // La serie finisce: `endedAt` chiude la generazione, senza bump di versione.
    await conn.update(task).set({ endedAt: now, updatedAt: now }).where(eq(task.id, taskId));
  }

  return { created, ended: plan.ended };
}
