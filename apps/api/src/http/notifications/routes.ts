import type { NotificationModule } from "@nando/core";
import { Hono } from "hono";

import { bearerAuth } from "@api/http/middleware/auth";
import type { ApiDeps, ApiEnv } from "@api/http/types";
import { createDismissNotificationRoute } from "./operations/dismiss-notification/route";
import { createGetNotificationSettingsRoute } from "./operations/get-notification-settings/route";
import { createListNotificationsRoute } from "./operations/list-notifications/route";
import { createReadAllNotificationsRoute } from "./operations/read-all-notifications/route";
import { createReadNotificationRoute } from "./operations/read-notification/route";
import { createUpdateNotificationSettingsRoute } from "./operations/update-notification-settings/route";

/**
 * Composizione del route group `notifications`: centro notifiche e offset di
 * default. L'autenticazione sta sul prefisso; il destinatario è sempre
 * l'owner impostato da `bearerAuth`, mai un campo del client.
 */
export function createNotificationRoutes(deps: ApiDeps, notifications: NotificationModule) {
  const auth = bearerAuth(deps.config.INTERNAL_TOKEN, deps.config.OWNER_USER_ID);

  return new Hono<ApiEnv>()
    .use("/api/notifications", auth)
    .use("/api/notifications/*", auth)
    .route("/", createListNotificationsRoute(notifications))
    .route("/", createGetNotificationSettingsRoute(notifications))
    .route("/", createUpdateNotificationSettingsRoute(deps, notifications))
    .route("/", createReadAllNotificationsRoute(deps, notifications))
    .route("/", createReadNotificationRoute(deps, notifications))
    .route("/", createDismissNotificationRoute(deps, notifications));
}
