import { describe, expect, it } from "vitest";

import type { NotificationItem, NotificationPage } from "@web/lib/queries/notifications";
import { dismissInPage, markAllReadInPage, markReadInPage } from "./notification-cache";
import { notificationHref } from "./notification-link";
import { sortNotifications } from "./notification-order";

const AT = "2026-12-03T10:00:00.000Z";

function item(overrides: Partial<NotificationItem>): NotificationItem {
  return {
    id: "n-1",
    source: "tasks",
    entityRef: { type: "task_occurrence", id: "occ-1" },
    trigger: "task.dueSoon",
    title: "Pagare l'affitto",
    body: "Scade oggi alle 09:00.",
    deepLink: "/tasks/task-1",
    priority: "normal",
    createdAt: "2026-12-03T08:00:00.000Z",
    readAt: null,
    dismissedAt: null,
    resolvedAt: null,
    resolutionReason: null,
    ...overrides,
  };
}

function page(items: NotificationItem[], unreadCount: number): NotificationPage {
  return { items, nextCursor: null, unreadCount };
}

describe("sortNotifications", () => {
  it("puts higher priority first, then the most recent", () => {
    const sorted = sortNotifications([
      item({ id: "old-normal", createdAt: "2026-12-01T08:00:00.000Z" }),
      item({ id: "new-low", priority: "low", createdAt: "2026-12-03T09:00:00.000Z" }),
      item({ id: "new-normal", createdAt: "2026-12-03T08:00:00.000Z" }),
      item({ id: "old-high", priority: "high", createdAt: "2026-11-30T08:00:00.000Z" }),
    ]);

    expect(sorted.map((entry) => entry.id)).toEqual([
      "old-high",
      "new-normal",
      "old-normal",
      "new-low",
    ]);
  });
});

describe("notificationHref", () => {
  it("opens the occurrence the notification is about", () => {
    expect(notificationHref(item({}))).toBe("/tasks/task-1?occurrence=occ-1");
  });

  it("keeps other links as they are", () => {
    expect(notificationHref(item({ deepLink: null }))).toBeNull();
    expect(notificationHref(item({ entityRef: { type: "habit", id: "h-1" } }))).toBe(
      "/tasks/task-1",
    );
    expect(notificationHref(item({ deepLink: "/tasks/task-1?occurrence=x" }))).toBe(
      "/tasks/task-1?occurrence=x",
    );
  });
});

describe("notification cache", () => {
  it("marks one as read and lowers the badge once", () => {
    const before = page([item({ id: "a" }), item({ id: "b" })], 2);
    const after = markReadInPage(before, "a", AT);

    expect(after.unreadCount).toBe(1);
    expect(after.items.find((entry) => entry.id === "a")?.readAt).toBe(AT);
    expect(markReadInPage(after, "a", AT)).toBe(after);
  });

  it("removes a dismissed row and lowers the badge only if it was unread", () => {
    const before = page([item({ id: "a" }), item({ id: "b", readAt: AT })], 1);

    expect(dismissInPage(before, "b")).toEqual(page([item({ id: "a" })], 1));
    expect(dismissInPage(before, "a")).toEqual(page([item({ id: "b", readAt: AT })], 0));
  });

  it("clears the badge on read-all, including unread items beyond the page", () => {
    const after = markAllReadInPage(page([item({ id: "a" })], 12), AT);

    expect(after.unreadCount).toBe(0);
    expect(after.items.every((entry) => entry.readAt !== null)).toBe(true);
  });
});
