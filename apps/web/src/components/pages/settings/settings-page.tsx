import { Stack, Title } from "@mantine/core";
import { useTranslation } from "react-i18next";

import { ReminderDefaults } from "./reminder-defaults";

export function SettingsPage() {
  const { t } = useTranslation();

  return (
    <Stack gap="xl">
      <Title order={1}>{t("settings.title")}</Title>
      <ReminderDefaults />
    </Stack>
  );
}
