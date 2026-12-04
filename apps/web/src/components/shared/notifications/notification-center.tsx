import {
  Box,
  Button,
  CloseButton,
  EmptyState,
  Group,
  Loader,
  ScrollArea,
  Stack,
  Text,
  UnstyledButton,
  VisuallyHidden,
} from "@mantine/core";
import { IconBellOff, IconSettings } from "@tabler/icons-react";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { formatRelativeTime } from "@web/lib/format/relative-time";
import { notificationHref } from "@web/lib/notifications/notification-link";
import { sortNotifications } from "@web/lib/notifications/notification-order";
import type { NotificationItem, NotificationPage } from "@web/lib/queries/notifications";
import classes from "./notification-center.module.css";
import { useNotificationActions } from "./use-notification-actions";

type NotificationCenterProps = {
  query: UseQueryResult<NotificationPage>;
  onClose: () => void;
};

/**
 * Contenuto del popover: le notifiche attive per priorità e data, il dismiss
 * per riga, «Segna tutte come lette» e, nel piede, le Impostazioni dei
 * promemoria, che su telefono non hanno una voce nella bottom nav.
 */
export function NotificationCenter({ query, onClose }: NotificationCenterProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const actions = useNotificationActions();
  const unread = query.data?.unreadCount ?? 0;
  const items = sortNotifications(query.data?.items ?? []);
  // Il tempo relativo si conta dall'ultimo fetch: il polling lo aggiorna ogni minuto.
  const now = new Date(query.dataUpdatedAt);

  function open(item: NotificationItem) {
    if (item.readAt === null) actions.read(item.id);

    const href = notificationHref(item);
    if (href === null) return;

    onClose();
    void navigate({ href });
  }

  return (
    <Stack gap={0}>
      <Group justify="space-between" gap="xs" px="md" py="xs" className={classes.head}>
        <Text fz="sm" fw={600}>
          {t("notifications.title")}
        </Text>
        {unread > 0 ? (
          <Button variant="subtle" size="compact-xs" onClick={actions.readAll}>
            {t("notifications.readAll")}
          </Button>
        ) : null}
      </Group>

      <ScrollArea.Autosize mah="min(420px, calc(100dvh - 180px))" type="auto">
        {query.isPending ? (
          <Group justify="center" py="xl">
            <Loader size="sm" />
          </Group>
        ) : query.isError && items.length === 0 ? (
          <Stack align="center" gap="xs" py="lg" px="md">
            <Text fz="sm" c="dimmed" ta="center">
              {t("notifications.error")}
            </Text>
            <Button variant="default" size="xs" onClick={() => void query.refetch()}>
              {t("notifications.retry")}
            </Button>
          </Stack>
        ) : items.length === 0 ? (
          <EmptyState
            py="xl"
            size="sm"
            icon={<IconBellOff size={20} stroke={1.5} />}
            title={t("notifications.empty")}
          />
        ) : (
          <Box component="ul" className={classes.list}>
            {items.map((item) => (
              <NotificationRow
                key={item.id}
                item={item}
                relative={formatRelativeTime(item.createdAt, now)}
                onOpen={() => open(item)}
                onDismiss={() => actions.dismiss(item.id)}
              />
            ))}
          </Box>
        )}
      </ScrollArea.Autosize>

      <Group px="xs" py={6} className={classes.foot}>
        <Button
          component={Link}
          to="/settings"
          onClick={onClose}
          variant="subtle"
          size="compact-sm"
          color="gray"
          leftSection={<IconSettings size={16} stroke={1.6} />}
        >
          {t("notifications.settings")}
        </Button>
      </Group>
    </Stack>
  );
}

type NotificationRowProps = {
  item: NotificationItem;
  relative: string;
  onOpen: () => void;
  onDismiss: () => void;
};

function NotificationRow({ item, relative, onOpen, onDismiss }: NotificationRowProps) {
  const { t } = useTranslation();
  const unread = item.readAt === null;

  return (
    <Box
      component="li"
      className={classes.row}
      data-priority={item.priority}
      data-unread={unread || undefined}
    >
      <UnstyledButton className={classes.rowMain} onClick={onOpen}>
        <Group gap="sm" align="flex-start" wrap="nowrap">
          <span className={classes.dot} aria-hidden="true" />
          <Stack gap={2} miw={0}>
            <Text fz="sm" fw={unread ? 600 : 400} lineClamp={2}>
              {item.title}
            </Text>
            <Text fz="xs" c="dimmed" lineClamp={2}>
              {item.body ? `${item.body} · ${relative}` : relative}
            </Text>
            {unread ? <VisuallyHidden>{t("notifications.unread")}</VisuallyHidden> : null}
          </Stack>
        </Group>
      </UnstyledButton>
      <CloseButton
        size="sm"
        mt={8}
        onClick={onDismiss}
        aria-label={t("notifications.dismiss", { title: item.title })}
        title={t("notifications.dismiss", { title: item.title })}
      />
    </Box>
  );
}
