'use client';

import { useState } from 'react';
import { NotificationTray } from '@altitutor/ui';
import { NotificationItem } from './NotificationItem';
import {
  useNotifications,
  useUnreadCount,
  useMarkNotificationRead,
  useMarkNotificationsRead,
  useDismissNotifications,
} from '../api';
import type { Notification } from '../types';

export function NotificationsTray() {
  const [isOpen, setIsOpen] = useState(false);
  const { data: notifications = [], isLoading } = useNotifications();
  const { data: unreadCount = 0 } = useUnreadCount();
  const markReadMutation = useMarkNotificationRead();
  const markAllReadMutation = useMarkNotificationsRead();
  const dismissMutation = useDismissNotifications();

  const handleOpenNotification = (notification: Notification) => {
    if (!notification.read_at && notification.id) {
      markReadMutation.mutate(notification.id);
    }
  };

  return (
    <NotificationTray
      open={isOpen}
      onOpenChange={setIsOpen}
      unreadCount={unreadCount}
      isLoading={isLoading}
      isEmpty={notifications.length === 0}
      isMarkingAllRead={markAllReadMutation.isPending}
      onMarkAllRead={() => markAllReadMutation.mutate({ markAllRead: true })}
    >
      {notifications.map((notification: Notification) => (
        <NotificationItem
          key={notification.id}
          notification={notification}
          onDismiss={() => notification.id && dismissMutation.mutate([notification.id])}
          onMarkRead={notification.id ? () => handleOpenNotification(notification) : undefined}
          onOpen={() => {
            handleOpenNotification(notification);
            if (notification.action_url) {
              setIsOpen(false);
            }
          }}
        />
      ))}
    </NotificationTray>
  );
}
