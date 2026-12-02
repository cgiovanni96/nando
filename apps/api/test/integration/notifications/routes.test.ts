import { createNotificationModule, type NotificationRequestInput } from "@nando/core";
import { newId, systemClock } from "@nando/kernel";
import { outbox, TEST_OWNER_ID } from "@nando/platform";
import { afterAll, describe, expect, it } from "vitest";

import { createNotificationEventOutbox } from "@api/http/app";
import {
  notificationCommandRequestFactory,
  notificationListResponseSchema,
  notificationResponseSchema,
  notificationSettingsResponseSchema,
  readAllNotificationsResponseSchema,
  updateNotificationSettingsRequestFactory,
  type NotificationListData,
} from "@api/http/notifications/contract";
import { errorEnvelopeSchema } from "@api/http/envelope";
import { config, get, handle, post } from "./helpers";

afterAll(async () => {
  await handle.close();
});

// Il producer arriva con NAS-166: qui le notifiche nascono dalla porta, come
// farà il consumer di Tasks, e scattano con il dispatcher.
const notifications = createNotificationModule({
  db: handle.db,
  clock: systemClock,
  ids: newId,
  outbox: createNotificationEventOutbox(),
  defaultTimeZone: config.OWNER_TIME_ZONE,
});

async function fireNotification(overrides: Partial<NotificationRequestInput> = {}): Promise<void> {
  const occurrenceId = newId();
  const result = await notifications.ports.requests.request({
    requestId: newId(),
    recipientId: TEST_OWNER_ID,
    dedupKey: `task:${occurrenceId}:dueSoon`,
    threadKey: `task:${occurrenceId}`,
    source: "tasks",
    entityRef: { type: "task_occurrence", id: occurrenceId },
    trigger: "task.dueSoon",
    triggerAt: new Date(Date.now() - 60_000),
    timeZone: config.OWNER_TIME_ZONE,
    title: "Pagare l'affitto",
    body: "Scade alle 09:00.",
    deepLink: null,
    priority: "normal",
    ...overrides,
  });

  if (!result.ok) throw new Error(result.error.message);
  await notifications.commands.dispatchDue();
}

async function listNotifications(query = ""): Promise<NotificationListData> {
  const response = await get(`/api/notifications${query}`);
  const parsed = notificationListResponseSchema.safeParse(await response.json());

  expect(response.status).toBe(200);
  expect(parsed.success).toBe(true);
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error));

  return parsed.data.data;
}

describe("notifications routes", () => {
  it("lists the active notifications with the badge count", async () => {
    await fireNotification({ title: "Prima" });
    await fireNotification({ title: "Seconda", priority: "high" });

    const page = await listNotifications();

    expect(page.items.map((item) => item.title)).toEqual(["Seconda", "Prima"]);
    expect(page.unreadCount).toBe(2);
    expect(page.nextCursor).toBeNull();
    expect(page.items[0]?.entityRef.type).toBe("task_occurrence");
  });

  it("paginates with an opaque cursor and keeps the badge on every page", async () => {
    await fireNotification({ title: "Prima" });
    await fireNotification({ title: "Seconda" });
    await fireNotification({ title: "Terza" });

    const first = await listNotifications("?limit=2");
    expect(first.items).toHaveLength(2);
    expect(first.unreadCount).toBe(3);
    expect(first.nextCursor).not.toBeNull();

    const second = await listNotifications(
      `?limit=2&cursor=${encodeURIComponent(first.nextCursor ?? "")}`,
    );
    expect(second.items.map((item) => item.title)).toEqual(["Prima"]);
    expect(second.unreadCount).toBe(3);
  });

  it("read keeps the notification in the center and drops it from the badge", async () => {
    await fireNotification();
    const [item] = (await listNotifications()).items;
    if (!item) throw new Error("Notifica assente.");

    const commandId = newId();
    const response = await post(
      `/api/notifications/${item.id}/read`,
      notificationCommandRequestFactory({ commandId }),
    );
    const parsed = notificationResponseSchema.safeParse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.data.readAt).not.toBeNull();

    const page = await listNotifications();
    expect(page.items).toHaveLength(1);
    expect(page.unreadCount).toBe(0);

    const replay = await post(
      `/api/notifications/${item.id}/read`,
      notificationCommandRequestFactory({ commandId }),
    );
    expect(await replay.json()).toEqual(parsed.data);
  });

  it("dismiss implies read and removes the notification from the center", async () => {
    await fireNotification({ title: "Da dismettere" });
    await fireNotification({ title: "Resta" });
    const target = (await listNotifications()).items.find((item) => item.title === "Da dismettere");
    if (!target) throw new Error("Notifica assente.");

    const response = await post(
      `/api/notifications/${target.id}/dismiss`,
      notificationCommandRequestFactory({ commandId: newId() }),
    );
    const parsed = notificationResponseSchema.safeParse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.data?.data.dismissedAt).not.toBeNull();
    expect(parsed.data?.data.readAt).toBe(parsed.data?.data.dismissedAt);

    const page = await listNotifications();
    expect(page.items.map((item) => item.title)).toEqual(["Resta"]);
    expect(page.unreadCount).toBe(1);
  });

  it("read-all clears the badge and leaves the notifications in the center", async () => {
    await fireNotification();
    await fireNotification();

    const response = await post(
      "/api/notifications/read-all",
      notificationCommandRequestFactory({ commandId: newId() }),
    );
    const parsed = readAllNotificationsResponseSchema.safeParse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.data?.data.updated).toBe(2);

    const page = await listNotifications();
    expect(page.items).toHaveLength(2);
    expect(page.unreadCount).toBe(0);
  });

  it("the badge ignores a resolved notification", async () => {
    const occurrenceId = newId();
    const dedupKey = `task:${occurrenceId}:dueSoon`;
    await fireNotification({ dedupKey });
    await fireNotification();

    await notifications.ports.requests.resolve({
      recipientId: TEST_OWNER_ID,
      target: { dedupKey },
      reason: "completed",
    });

    const page = await listNotifications();
    expect(page.items).toHaveLength(1);
    expect(page.unreadCount).toBe(1);
  });

  it("answers 404 on an unknown notification", async () => {
    const response = await post(
      `/api/notifications/${newId()}/read`,
      notificationCommandRequestFactory({ commandId: newId() }),
    );
    const parsed = errorEnvelopeSchema.safeParse(await response.json());

    expect(response.status).toBe(404);
    expect(parsed.data?.error.code).toBe("not_found");
  });

  it("reads the default offsets before they are ever saved", async () => {
    const response = await get("/api/notifications/settings");
    const parsed = notificationSettingsResponseSchema.safeParse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.data?.data).toEqual({
      allDayOffsetMinutes: 1440,
      allDayReferenceTime: "08:00",
      timedOffsetMinutes: 30,
      timeZone: config.OWNER_TIME_ZONE,
      version: 0,
      updatedAt: null,
    });
  });

  it("updates the offsets and writes NotificationSettingsChanged in the same command", async () => {
    const response = await post(
      "/api/notifications/settings",
      updateNotificationSettingsRequestFactory({
        commandId: newId(),
        allDayOffsetMinutes: 0,
        timedOffsetMinutes: 60,
      }),
    );
    const parsed = notificationSettingsResponseSchema.safeParse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.data?.data).toMatchObject({
      allDayOffsetMinutes: 0,
      timedOffsetMinutes: 60,
      version: 1,
    });

    const events = await handle.db.select().from(outbox);
    expect(events.map((row) => row.type)).toEqual(["NotificationSettingsChanged"]);

    const read = await get("/api/notifications/settings");
    const reread = notificationSettingsResponseSchema.safeParse(await read.json());
    expect(reread.data?.data.timedOffsetMinutes).toBe(60);
  });

  it("rejects an offset longer than a week", async () => {
    const response = await post("/api/notifications/settings", {
      ...updateNotificationSettingsRequestFactory({ commandId: newId() }),
      timedOffsetMinutes: 10081,
    });
    const parsed = errorEnvelopeSchema.safeParse(await response.json());

    expect(response.status).toBe(400);
    expect(parsed.data?.error.code).toBe("validation_error");
    expect(await handle.db.select().from(outbox)).toHaveLength(0);
  });
});
