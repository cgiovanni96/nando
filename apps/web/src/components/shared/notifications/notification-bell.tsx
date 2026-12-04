import { ActionIcon, Indicator, Popover } from "@mantine/core";
import { IconBell } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { notificationsQueryOptions } from "@web/lib/queries/notifications";
import { NotificationCenter } from "./notification-center";
import classes from "./notification-center.module.css";

const BADGE_MAX = 9;

/**
 * Campanella della topbar (ADR-0029), su desktop e telefono. Il badge conta
 * le non lette non risolte; la query fa polling ogni 60 secondi e al focus,
 * quindi una notifica nuova aggiorna il badge senza toast.
 */
export function NotificationBell() {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  const isBrowser = typeof window !== "undefined";
  const query = useQuery({ ...notificationsQueryOptions, enabled: isBrowser });
  const unread = query.data?.unreadCount ?? 0;
  const label =
    unread > 0 ? t("notifications.bellUnread", { count: unread }) : t("notifications.title");

  return (
    <Popover
      opened={opened}
      onChange={setOpened}
      position="bottom-end"
      width={380}
      shadow="md"
      radius="md"
      trapFocus
      returnFocus
      classNames={{ dropdown: classes.dropdown }}
    >
      <Indicator
        label={unread}
        maxValue={BADGE_MAX}
        disabled={unread === 0}
        size={16}
        offset={4}
        color="danger"
        attributes={{ indicator: { "aria-hidden": true } }}
      >
        <Popover.Target>
          <ActionIcon
            onClick={() => setOpened((current) => !current)}
            aria-label={label}
            title={t("notifications.title")}
          >
            <IconBell size={18} stroke={1.6} />
          </ActionIcon>
        </Popover.Target>
      </Indicator>

      <Popover.Dropdown p={0} aria-label={t("notifications.title")}>
        <NotificationCenter query={query} onClose={() => setOpened(false)} />
      </Popover.Dropdown>
    </Popover>
  );
}
