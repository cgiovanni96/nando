import { task, taskOccurrence } from "@nando/core";
import { fixedClock } from "@nando/kernel";
import { createTestDatabase, outbox, seedOwner, TEST_OWNER_ID } from "@nando/platform";
import { and, asc, eq, lt } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { DEMO_DAILY_DAYS_BEHIND, DEMO_TITLES, seedDemo } from "@api/demo-seed";
import { INITIAL_SPACE_ID, seedInitialSpace } from "@api/seed";

const handle = createTestDatabase();
const timeZone = "Europe/Rome";

// Venerdì prima del cambio d'ora di marzo 2026 (domenica 29): la demo
// attraversa il passaggio da CET a CEST.
const now = new Date("2026-03-27T10:00:00.000Z");
const clock = fixedClock(now);

afterAll(async () => {
  await handle.close();
});

async function seed() {
  await seedOwner(handle.db, TEST_OWNER_ID);
  await seedInitialSpace(handle.db);
  return seedDemo({ db: handle.db, clock, timeZone });
}

async function occurrencesOf(taskId: string) {
  return handle.db
    .select()
    .from(taskOccurrence)
    .where(eq(taskOccurrence.taskId, taskId))
    .orderBy(asc(taskOccurrence.recurrenceAt));
}

describe("seed della demo M3", () => {
  it("crea la serie giornaliera in ritardo, alle 08:00 locali anche dopo il cambio d'ora", async () => {
    const result = await seed();
    if (result.status !== "seeded") throw new Error("atteso seeded");

    expect(result.daily).toMatchObject({
      title: DEMO_TITLES.daily,
      spaceId: INITIAL_SPACE_ID,
      recurrenceRule: "FREQ=DAILY",
      timeZone,
    });

    const overdue = await handle.db
      .select({ id: taskOccurrence.id })
      .from(taskOccurrence)
      .where(
        and(
          eq(taskOccurrence.taskId, result.daily.id),
          eq(taskOccurrence.status, "open"),
          lt(taskOccurrence.endAt, now),
        ),
      );

    // Tre giorni indietro più quella di oggi alle 08:00, già passata.
    expect(overdue).toHaveLength(DEMO_DAILY_DAYS_BEHIND + 1);

    const rows = await occurrencesOf(result.daily.id);
    const byDay = new Map(rows.map((row) => [row.endAt?.toISOString().slice(0, 10), row.endAt]));

    expect(byDay.get("2026-03-24")?.toISOString()).toBe("2026-03-24T07:00:00.000Z");
    expect(byDay.get("2026-03-30")?.toISOString()).toBe("2026-03-30T06:00:00.000Z");
  });

  it("crea la settimanale con la seconda occorrenza come Exception alle 19:00", async () => {
    const result = await seed();
    if (result.status !== "seeded") throw new Error("atteso seeded");

    const [first, second, third] = await occurrencesOf(result.weekly.id);

    expect(first).toMatchObject({
      isException: false,
      startAt: new Date("2026-03-28T17:00:00.000Z"),
      endAt: new Date("2026-03-28T18:00:00.000Z"),
    });
    expect(second).toMatchObject({
      isException: true,
      startAt: new Date("2026-04-04T17:00:00.000Z"),
      endAt: new Date("2026-04-04T18:00:00.000Z"),
    });
    // Dopo il cambio d'ora la regola resta alle 18:00 locali.
    expect(third).toMatchObject({
      isException: false,
      startAt: new Date("2026-04-11T16:00:00.000Z"),
    });
  });

  it("crea il task con un promemoria personalizzato che scatta pochi minuti dopo", async () => {
    const result = await seed();
    if (result.status !== "seeded") throw new Error("atteso seeded");

    expect(result.reminder).toMatchObject({
      title: DEMO_TITLES.reminder,
      recurrenceRule: null,
      reminderMode: "custom",
      reminderOffsetMinutes: 30,
      schedule: { allDay: false, to: new Date("2026-03-27T10:35:00.000Z") },
    });
  });

  it("scrive gli eventi nell'outbox, così il worker registra le notifiche", async () => {
    await seed();

    const events = await handle.db
      .select({ type: outbox.type })
      .from(outbox)
      .where(eq(outbox.status, "pending"));
    const types = new Set(events.map((event) => event.type));

    expect(types).toContain("TaskOccurrenceScheduled");
    expect(types).toContain("TaskOccurrenceRescheduled");
    expect(types).toContain("TaskReminderChanged");
    expect(events.length).toBeGreaterThan(3);
  });

  it("una seconda esecuzione non duplica la demo", async () => {
    await seed();
    const again = await seed();

    expect(again).toEqual({ status: "skipped" });

    const tasks = await handle.db.select({ id: task.id }).from(task);
    expect(tasks).toHaveLength(3);
  });
});
