/**
 * Indirizzo che apre una notifica. Il producer di Tasks scrive il link al
 * Task; l'occorrenza sta in `entityRef`, così il clic apre proprio quella
 * della serie e non la prima aperta.
 */
export function notificationHref(item: {
  deepLink: string | null;
  entityRef: { type: string; id: string };
}): string | null {
  if (item.deepLink === null) return null;
  if (item.entityRef.type !== "task_occurrence") return item.deepLink;
  if (!item.deepLink.startsWith("/tasks/") || item.deepLink.includes("?")) return item.deepLink;

  return `${item.deepLink}?${new URLSearchParams({ occurrence: item.entityRef.id }).toString()}`;
}
