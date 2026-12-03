/**
 * Search della pagina task: `occurrence` sceglie l'occorrenza di una serie.
 * Senza, il server mostra la prima aperta.
 */
export type TaskSearch = { occurrence?: string };

export function validateTaskSearch(search: Record<string, unknown>): TaskSearch {
  return typeof search.occurrence === "string" && search.occurrence.length > 0
    ? { occurrence: search.occurrence }
    : {};
}

/**
 * Link alla pagina di un'occorrenza. Anche un task senza regola può averne più
 * di una, dopo la rimozione della regola: l'indirizzo resta esplicito.
 */
export function taskLinkSearch(item: { occurrenceId: string }): TaskSearch {
  return { occurrence: item.occurrenceId };
}
