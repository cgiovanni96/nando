import { and, eq, isNotNull, isNull, ne } from "drizzle-orm";

import { anchorFromRow, scheduleColumns, scheduleFromRow } from "./mapper";
import type { TaskCommandDb, TaskEventOutbox } from "./ports";
import { parseRecurrenceRule } from "./recurrence";
import type { LocalDate } from "./schedule";
import { task, taskOccurrence } from "./schema";
import { planSeriesWindow, slotKey } from "./series";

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
 * Slot occupati dagli altri Task della stessa serie. Dopo uno split le
 * occorrenze toccate restano al Task vecchio (ADR-0029): il Task nuovo non
 * genera nei loro giorni, così la serie non mostra due segnali per lo stesso
 * slot.
 */
export async function siblingSlots(
  conn: TaskCommandDb,
  input: { taskId: string; seriesId: string; timeZone: string },
): Promise<Set<LocalDate>> {
  const rows = await conn
    .select({ recurrenceAt: taskOccurrence.recurrenceAt })
    .from(taskOccurrence)
    .innerJoin(task, eq(task.id, taskOccurrence.taskId))
    .where(
      and(
        eq(task.seriesId, input.seriesId),
        ne(task.id, input.taskId),
        isNull(task.deletedAt),
        isNotNull(taskOccurrence.recurrenceAt),
      ),
    );

  const slots = new Set<LocalDate>();
  for (const row of rows) {
    if (row.recurrenceAt) slots.add(slotKey(row.recurrenceAt, input.timeZone));
  }
  return slots;
}

/**
 * Materializza la finestra della serie sulla connessione del chiamante: legge
 * il Task con la sua ancora e gli slot occupati, pianifica con
 * `planSeriesWindow` e inserisce le occorrenze nuove.
 *
 * È idempotente: uno slot già occupato non genera, e l'inserimento ignora i
 * conflitti su `(task_id, recurrence_at)`, quindi una seconda esecuzione sulla
 * stessa finestra non crea nulla e non scrive eventi. È un no-op per un task
 * senza regola o senza ancora, cancellato o con la serie già finita. Gli
 * eventi `TaskOccurrenceScheduled` nascono solo per le righe davvero inserite
 * e sulla stessa `conn`, così aggregato e outbox committano insieme
 * (ADR-0029).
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
      anchorAllDay: task.anchorAllDay,
      anchorStartDate: task.anchorStartDate,
      anchorEndDate: task.anchorEndDate,
      anchorStartAt: task.anchorStartAt,
      anchorEndAt: task.anchorEndAt,
    })
    .from(task)
    .where(eq(task.id, taskId))
    .limit(1)
    .for("update");

  if (!current || current.deletedAt || current.endedAt || !current.recurrenceRule) return nothing();

  // Senza ancora non c'è forma da replicare: la serie non ha nulla da
  // materializzare.
  const anchor = anchorFromRow(current);
  if (!anchor) return nothing();

  const rule = parseRecurrenceRule(current.recurrenceRule);
  if (!rule.ok) {
    throw new Error(`La regola di ricorrenza salvata non è valida: ${rule.error.message}`);
  }

  const occurrences = await conn
    .select({ recurrenceAt: taskOccurrence.recurrenceAt })
    .from(taskOccurrence)
    .where(eq(taskOccurrence.taskId, taskId));

  const existing = await siblingSlots(conn, {
    taskId,
    seriesId: current.seriesId,
    timeZone: current.timeZone,
  });
  for (const occurrence of occurrences) {
    if (occurrence.recurrenceAt) existing.add(slotKey(occurrence.recurrenceAt, current.timeZone));
  }

  const plan = planSeriesWindow({ rule: rule.value, anchor, existing, now });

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
