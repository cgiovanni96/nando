import type { TaskNotificationProducer } from "@nando/core";
import type { EventConsumer } from "@nando/platform";

/** Nome stabile del consumer: finisce nella coda `event.task-notifications`. */
export const TASK_NOTIFICATIONS_CONSUMER = "task-notifications";

/**
 * Consumer di Tasks verso Notifications (ADR-0029): ogni evento passa al
 * producer del core, sulla transazione della ricevuta, così richiesta e
 * ricevuta committano insieme e un replay non riesegue l'handler.
 */
export function createTaskNotificationsConsumer(producer: TaskNotificationProducer): EventConsumer {
  return {
    name: TASK_NOTIFICATIONS_CONSUMER,
    eventTypes: producer.eventTypes,
    handle: (event, tx) =>
      producer.handle({ eventId: event.eventId, type: event.type, payload: event.payload }, tx),
  };
}

/**
 * Consumer registrati dal composition root del worker. Habits arriva in M5.
 */
export function createConsumers(deps: {
  taskNotifications: TaskNotificationProducer;
}): readonly EventConsumer[] {
  return [createTaskNotificationsConsumer(deps.taskNotifications)];
}
