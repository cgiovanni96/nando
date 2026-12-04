import type { NotificationPage } from "@web/lib/queries/notifications";

/**
 * Aggiornamenti ottimistici del centro: il badge cambia subito, il polling e
 * l'invalidazione dopo la mutazione riportano la verità del server.
 */
export function markReadInPage(page: NotificationPage, id: string, at: string): NotificationPage {
  const target = page.items.find((item) => item.id === id);
  if (!target || target.readAt !== null) return page;

  return {
    ...page,
    items: page.items.map((item) => (item.id === id ? { ...item, readAt: at } : item)),
    unreadCount: Math.max(0, page.unreadCount - 1),
  };
}

/** Dismiss implica read: la riga sparisce e, se non letta, scala il badge. */
export function dismissInPage(page: NotificationPage, id: string): NotificationPage {
  const target = page.items.find((item) => item.id === id);
  if (!target) return page;

  return {
    ...page,
    items: page.items.filter((item) => item.id !== id),
    unreadCount: target.readAt === null ? Math.max(0, page.unreadCount - 1) : page.unreadCount,
  };
}

export function markAllReadInPage(page: NotificationPage, at: string): NotificationPage {
  return {
    ...page,
    items: page.items.map((item) => (item.readAt === null ? { ...item, readAt: at } : item)),
    unreadCount: 0,
  };
}
