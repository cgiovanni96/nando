import type { TaskModule } from "@nando/core";
import { Hono } from "hono";

import { bearerAuth } from "@api/http/middleware/auth";
import type { ApiDeps, ApiEnv } from "@api/http/types";
import { createCancelTaskRoute } from "./operations/cancel-task/route";
import { createCompleteTaskRoute } from "./operations/complete-task/route";
import { createCreateTaskRoute } from "./operations/create-task/route";
import { createDeleteTaskRoute } from "./operations/delete-task/route";
import { createGetTaskRoute } from "./operations/get-task/route";
import { createListTasksRoute } from "./operations/list-tasks/route";
import { createMoveTaskRoute } from "./operations/move-task/route";
import { createRestoreTaskRoute } from "./operations/restore-task/route";
import { createSkipTaskRoute } from "./operations/skip-task/route";
import { createSkipEarlierRoute } from "./operations/skip-earlier/route";
import { createUpdateTaskRoute } from "./operations/update-task/route";
import { createMarkTodoTaskRoute } from "./operations/mark-todo-task/route";
import { createReopenTaskRoute } from "./operations/reopen-task/route";
import { createStartTaskRoute } from "./operations/start-task/route";
import { createTaskHistoryRoute } from "./operations/task-history/route";
import { createSetRecurrenceRoute } from "./operations/set-recurrence/route";
import { createRemoveRecurrenceRoute } from "./operations/remove-recurrence/route";
import { createCancelSeriesRoute } from "./operations/cancel-series/route";
import { createRescheduleTaskRoute } from "./operations/reschedule-task/route";
import { createSetReminderRoute } from "./operations/set-reminder/route";

/**
 * Composizione del route group `tasks`.
 *
 * L'autenticazione è applicata una volta sul prefisso; le route sono
 * concatenate per conservare il tipo di ogni endpoint in `hc<AppType>`.
 */
export function createTaskRoutes(deps: ApiDeps, tasks: TaskModule) {
  const auth = bearerAuth(deps.config.INTERNAL_TOKEN, deps.config.OWNER_USER_ID);

  return new Hono<ApiEnv>()
    .use("/api/tasks", auth)
    .use("/api/tasks/*", auth)
    .route("/", createListTasksRoute(tasks))
    .route("/", createGetTaskRoute(tasks))
    .route("/", createTaskHistoryRoute(tasks))
    .route("/", createCreateTaskRoute(deps, tasks))
    .route("/", createUpdateTaskRoute(deps, tasks))
    .route("/", createMoveTaskRoute(deps, tasks))
    .route("/", createStartTaskRoute(deps, tasks))
    .route("/", createMarkTodoTaskRoute(deps, tasks))
    .route("/", createCompleteTaskRoute(deps, tasks))
    .route("/", createReopenTaskRoute(deps, tasks))
    .route("/", createSkipTaskRoute(deps, tasks))
    .route("/", createSkipEarlierRoute(deps, tasks))
    .route("/", createCancelTaskRoute(deps, tasks))
    .route("/", createDeleteTaskRoute(deps, tasks))
    .route("/", createRestoreTaskRoute(deps, tasks))
    .route("/", createSetRecurrenceRoute(deps, tasks))
    .route("/", createRescheduleTaskRoute(deps, tasks))
    .route("/", createSetReminderRoute(deps, tasks))
    .route("/", createRemoveRecurrenceRoute(deps, tasks))
    .route("/", createCancelSeriesRoute(deps, tasks));
}
