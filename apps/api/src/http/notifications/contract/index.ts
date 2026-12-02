// Superficie pubblica del contratto del centro notifiche.
//
// I contract delle operazioni importano `./shared`, mai questo barrel, così
// non si creano cicli. Test, esempi e strumenti importano da qui.

export {
  EXAMPLE_COMMAND_ID,
  EXAMPLE_ENTITY_ID,
  EXAMPLE_NOTIFICATION_ID,
  EXAMPLE_OLDER_NOTIFICATION_ID,
  EXAMPLE_TIMESTAMP,
  notificationCommandRequestExample,
  notificationCommandRequestFactory,
  notificationCommandRequestSchema,
  notificationDtoFactory,
  notificationDtoSchema,
  notificationIdParamsSchema,
  notificationResponseSchema,
  notificationSettingsDtoFactory,
  notificationSettingsDtoSchema,
  notificationSettingsResponseSchema,
  reminderOffsetSchema,
  type NotificationCommandRequest,
  type NotificationDto,
  type NotificationSettingsDto,
} from "./shared";
export {
  listNotificationsQuerySchema,
  notificationListDataSchema,
  notificationListResponseExample,
  notificationListResponseSchema,
  type NotificationListData,
} from "@api/http/notifications/operations/list-notifications/contract";
export { readNotificationResponseExample } from "@api/http/notifications/operations/read-notification/contract";
export { dismissNotificationResponseExample } from "@api/http/notifications/operations/dismiss-notification/contract";
export {
  readAllNotificationsDataSchema,
  readAllNotificationsResponseExample,
  readAllNotificationsResponseSchema,
} from "@api/http/notifications/operations/read-all-notifications/contract";
export { notificationSettingsResponseExample } from "@api/http/notifications/operations/get-notification-settings/contract";
export {
  updatedNotificationSettingsResponseExample,
  updateNotificationSettingsRequestExample,
  updateNotificationSettingsRequestFactory,
  updateNotificationSettingsRequestSchema,
  type UpdateNotificationSettingsRequest,
} from "@api/http/notifications/operations/update-notification-settings/contract";
