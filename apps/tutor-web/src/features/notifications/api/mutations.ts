import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '@altitutor/ui';
import { notificationsApi } from './notifications';
import { notificationsKeys } from './queryKeys';

/**
 * Mark notification as read
 */
export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async ({ notificationId, runningGenerationId }: { notificationId: string; runningGenerationId?: string }) =>
      notificationsApi.markNotificationRead(notificationId, runningGenerationId),
    onError: () => toast({ title: 'Could not mark notification as read', description: 'Please try again.', variant: 'destructive' }),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: notificationsKeys.notifications() }),
      queryClient.invalidateQueries({ queryKey: notificationsKeys.unreadCount() }),
    ]),
  });
}

export function useMarkNotificationsRead() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (input?: { notificationIds?: string[]; markAllRead?: boolean }) =>
      notificationsApi.markNotificationsRead(input?.notificationIds, input?.markAllRead ?? false),
    onError: () => toast({ title: 'Could not mark notifications as read', description: 'Please try again.', variant: 'destructive' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: notificationsKeys.notifications() });
      queryClient.invalidateQueries({ queryKey: notificationsKeys.unreadCount() });
    },
  });
}

export function useDismissNotifications() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  return useMutation({
    mutationFn: async (notificationIds: string[]) =>
      notificationsApi.dismissNotifications(notificationIds),
    onError: () => toast({ title: 'Could not dismiss notification', description: 'Please try again.', variant: 'destructive' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: notificationsKeys.notifications() });
      queryClient.invalidateQueries({ queryKey: notificationsKeys.unreadCount() });
    },
  });
}
