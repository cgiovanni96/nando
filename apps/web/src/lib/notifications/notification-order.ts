type Priority = "low" | "normal" | "high";

const PRIORITY_RANK: Record<Priority, number> = { high: 0, normal: 1, low: 2 };

/**
 * Ordine del centro notifiche (ADR-0029): prima per priorità, poi dalla più
 * recente. L'API restituisce solo l'ordine per data, il popover aggiunge la
 * priorità sulla pagina caricata.
 */
export function sortNotifications<T extends { priority: Priority; createdAt: string }>(
  items: readonly T[],
): T[] {
  return items.toSorted(
    (a, b) =>
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      b.createdAt.localeCompare(a.createdAt),
  );
}
