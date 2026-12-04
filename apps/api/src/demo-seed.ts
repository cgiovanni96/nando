import {
  addDays,
  createSpaceModule,
  createTaskModule,
  fromLocalDateTime,
  localDate,
  task,
  taskOccurrence,
  type InboxSource,
  type ScheduleInput,
  type Task,
} from "@nando/core";
import { newId, type Clock, type Result } from "@nando/kernel";
import type { Database } from "@nando/platform";
import { and, asc, eq, isNull } from "drizzle-orm";

import { createTaskEventOutbox } from "@api/http/app";
import { INITIAL_SPACE_ID } from "@api/seed";

/** Titoli dei task della demo M3: il primo fa anche da marcatore del seed. */
export const DEMO_TITLES = {
  daily: "Prendere le vitamine",
  weekly: "Palestra",
  reminder: "Chiamare il medico",
} as const;

/** Giorni di ritardo della serie giornaliera: danno il conteggio e «Salta le precedenti». */
export const DEMO_DAILY_DAYS_BEHIND = 3;

/** Il promemoria del task singolo scatta circa cinque minuti dopo il seed. */
export const DEMO_REMINDER_OFFSET_MINUTES = 30;
const DEMO_REMINDER_DUE_IN_MINUTES = 35;

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export type DemoSeedResult =
  { status: "skipped" } | { status: "seeded"; daily: Task; weekly: Task; reminder: Task };

function unwrap<T>(result: Result<T>, step: string): T {
  if (!result.ok) {
    throw new Error(`Seed della demo, ${step}: ${result.error.message}`);
  }
  return result.value;
}

/** Istante ISO di un'ora locale, nella timezone dei task. */
function localInstant(date: string, hours: number, timeZone: string): string {
  return fromLocalDateTime({ date, timeMs: hours * HOUR_MS }, timeZone).toISOString();
}

/**
 * Seed di sviluppo della demo M3 (NAS-169), relativo al momento in cui gira:
 *
 * - una serie giornaliera alle 08:00 iniziata tre giorni fa, quindi con
 *   ritardi da raggruppare e da saltare;
 * - una serie settimanale 18:00–19:00 da domani, con la seconda occorrenza
 *   spostata alle 19:00 come Exception («Solo questa»);
 * - un task singolo con un promemoria personalizzato che scatta pochi minuti
 *   dopo il seed.
 *
 * Scrive solo con i comandi del core, quindi l'outbox riceve gli eventi e il
 * worker registra le notifiche come per un task creato dalla UI. Se la serie
 * giornaliera esiste già non fa nulla: rilanciarlo non duplica la demo.
 */
export async function seedDemo({
  db,
  clock,
  timeZone,
}: {
  db: Database;
  clock: Clock;
  timeZone: string;
}): Promise<DemoSeedResult> {
  const [existing] = await db
    .select({ id: task.id })
    .from(task)
    .where(and(eq(task.title, DEMO_TITLES.daily), isNull(task.deletedAt)))
    .limit(1);

  if (existing) return { status: "skipped" };

  const inboxSources: InboxSource[] = [];
  const spaces = createSpaceModule({ db, clock, ids: newId, inboxSources });
  const tasks = createTaskModule({
    db,
    clock,
    ids: newId,
    spacePort: { get: (spaceId) => spaces.queries.get(spaceId) },
    defaultTimeZone: timeZone,
    outbox: createTaskEventOutbox(),
  });

  const now = clock.now();
  const today = localDate(now, timeZone);
  const tomorrow = addDays(today, 1);

  const daily = unwrap(
    await tasks.commands.create({
      title: DEMO_TITLES.daily,
      spaceId: INITIAL_SPACE_ID,
      schedule: {
        allDay: false,
        from: null,
        to: localInstant(addDays(today, -DEMO_DAILY_DAYS_BEHIND), 8, timeZone),
      },
      recurrenceRule: "FREQ=DAILY",
    }),
    "serie giornaliera",
  );

  const weekly = unwrap(
    await tasks.commands.create({
      title: DEMO_TITLES.weekly,
      spaceId: INITIAL_SPACE_ID,
      schedule: {
        allDay: false,
        from: localInstant(tomorrow, 18, timeZone),
        to: localInstant(tomorrow, 19, timeZone),
      },
      recurrenceRule: "FREQ=WEEKLY",
    }),
    "serie settimanale",
  );

  // La seconda occorrenza della settimanale diventa l'Exception della demo.
  const [, second] = await db
    .select({ id: taskOccurrence.id })
    .from(taskOccurrence)
    .where(eq(taskOccurrence.taskId, weekly.id))
    .orderBy(asc(taskOccurrence.recurrenceAt))
    .limit(2);

  if (!second)
    throw new Error("Seed della demo: la serie settimanale non ha una seconda occorrenza.");

  const nextWeek = addDays(tomorrow, 7);
  const exception: ScheduleInput = {
    allDay: false,
    from: localInstant(nextWeek, 19, timeZone),
    to: localInstant(nextWeek, 20, timeZone),
  };

  unwrap(
    await tasks.commands.reschedule({
      taskId: weekly.id,
      occurrenceId: second.id,
      expectedVersion: weekly.version,
      scope: "occurrence",
      schedule: exception,
      recurrenceRule: null,
    }),
    "Exception della settimanale",
  );

  // Scadenza al minuto pieno: il promemoria cade su un giro del dispatcher.
  const dueAt = new Date(
    Math.ceil((now.getTime() + DEMO_REMINDER_DUE_IN_MINUTES * MINUTE_MS) / MINUTE_MS) * MINUTE_MS,
  );

  const single = unwrap(
    await tasks.commands.create({
      title: DEMO_TITLES.reminder,
      spaceId: INITIAL_SPACE_ID,
      schedule: { allDay: false, from: null, to: dueAt.toISOString() },
    }),
    "task con promemoria",
  );

  const reminder = unwrap(
    await tasks.commands.setReminder({
      taskId: single.id,
      expectedVersion: single.version,
      reminderMode: "custom",
      reminderOffsetMinutes: DEMO_REMINDER_OFFSET_MINUTES,
    }),
    "promemoria del task",
  );

  return { status: "seeded", daily, weekly, reminder };
}
