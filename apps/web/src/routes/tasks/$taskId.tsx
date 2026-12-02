import { createFileRoute } from "@tanstack/react-router";

import { TaskPage } from "@web/components/pages/task/task-page";
import { validateTaskSearch } from "@web/lib/router/task-search";

export const Route = createFileRoute("/tasks/$taskId")({
  validateSearch: validateTaskSearch,
  component: TaskPage,
});
