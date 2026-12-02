import type { TaskModule } from "@nando/core";
import type { Logger, ScheduledJob } from "@nando/platform";

/** Coda del job che estende la finestra delle serie (ADR-0011). */
export const SERIES_WINDOW_QUEUE = "task.series-window";

/** Ogni notte, dopo la ritenzione dell'outbox. */
export const SERIES_WINDOW_CRON = "30 2 * * *";

/**
 * Job giornaliero della finestra delle serie: chiama il comando del core, che
 * apre una transazione per ogni serie attiva. Il worker non scrive mai il
 * dominio da sé: qui c'è solo il comando.
 */
export function createSeriesWindowJob({
  tasks,
  logger,
}: {
  tasks: TaskModule;
  logger: Logger;
}): ScheduledJob {
  return {
    name: SERIES_WINDOW_QUEUE,
    cron: SERIES_WINDOW_CRON,
    run: async () => {
      const result = await tasks.commands.extendSeriesWindows();

      logger.info({ tasks: result.tasks, created: result.created }, "Finestre delle serie estese.");
    },
  };
}
