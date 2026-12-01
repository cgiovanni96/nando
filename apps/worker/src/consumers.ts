import type { EventConsumer } from "@nando/platform";

/**
 * Consumer dei job registrati dal composition root del worker.
 * Notifications si registra qui in NAS-164, Habits in M5.
 */
export const consumers: readonly EventConsumer[] = [];
