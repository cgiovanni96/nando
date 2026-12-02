import type { EventConsumer } from "@nando/platform";

/**
 * Consumer dei job registrati dal composition root del worker.
 * Il producer di Tasks verso Notifications si registra qui in NAS-166,
 * Habits in M5. Notifications non consuma eventi: dispatcher e purge sono job
 * pianificati.
 */
export const consumers: readonly EventConsumer[] = [];
