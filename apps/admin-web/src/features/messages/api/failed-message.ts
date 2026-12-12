'use client';

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { isFailureDetailQuery, messagesKeys } from './queryKeys';

const provider = z.enum(['TWILIO', 'IMESSAGE']);
const retryRoute = z.object({
  senderId: z.string(),
  provider,
  label: z.string().nullable(),
  address: z.string(),
});

const previewSchema = z.object({
  originalSenderId: z.string().nullable(),
  destination: z.string(),
  routes: z.array(retryRoute),
  reason: z.string().nullable(),
  originalRouteProblem: z.string().nullable(),
  attemptState: z.enum(['sent', 'failed', 'queued', 'unconfirmed', 'dismissed']).nullable(),
  requiresDuplicateConfirmation: z.boolean(),
  canRemove: z.boolean(),
});

const attemptSchema = z.object({ messageId: z.string(), created: z.boolean(), provider: provider.optional() });

export type MessageRetryRoute = z.infer<typeof retryRoute>;

function refreshFailedMessage(client: QueryClient, messageId: string) {
  void client.invalidateQueries({ predicate: ({ queryKey }) => {
    const [root, family] = queryKey;
    if (root === 'entity-communication') return family === 'messages';
    if (root !== messagesKeys.all[0]) return false;
    if (isFailureDetailQuery(queryKey, [messageId])) return true;
    return ['messages', 'messages-for-contact', 'conversations', 'conversations-by-contact', 'unread-count'].includes(String(family));
  } }, { cancelRefetch: false });
}

export function retryRouteLabel(route: MessageRetryRoute) {
  const address = route.label && route.label !== route.address ? `${route.label} (${route.address})` : route.address;
  return `${address} · ${route.provider === 'TWILIO' ? 'SMS' : 'iMessage'}`;
}

export function useFailedMessagePreview(messageId: string, enabled: boolean) {
  return useQuery({
    queryKey: messagesKeys.retryPreview(messageId),
    enabled,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = await getSupabaseClient().rpc('preview_staff_message_retry', { p_message_id: messageId }).abortSignal(signal);
      if (error) throw new Error(error.message);
      return previewSchema.parse(data);
    },
  });
}

export function useQueueFailedMessageRetry(messageId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async ({ route, destination, confirmDuplicateRisk }: {
      route: MessageRetryRoute;
      destination: string;
      confirmDuplicateRisk: boolean;
    }) => {
      const db = getSupabaseClient();
      const { data, error } = await db.rpc('queue_staff_message_retry', {
        p_message_id: messageId,
        p_sender_id: route.senderId,
        p_destination: destination,
        p_confirm_duplicate_risk: confirmDuplicateRisk,
      });
      if (error) throw new Error(error.message);
      const attempt = attemptSchema.parse(data);
      // The connector enqueues iMessage transactionally. A linked SMS is
      // claimed once at the existing send-message boundary.
      const dispatch = attempt.provider === 'TWILIO'
        ? await db.functions.invoke('send-message', { body: { messageId: attempt.messageId } }).catch(() => ({ error: true }))
        : null;
      return { ...attempt, statusUnknown: Boolean(dispatch?.error) };
    },
    onSettled: () => refreshFailedMessage(queryClient, messageId),
  });
}

export function useHideFailedMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async (messageId: string) => {
      const { error } = await getSupabaseClient().rpc('hide_staff_failed_message', { p_message_id: messageId });
      if (error) throw new Error(error.message);
    },
    onSuccess: (_result, messageId) => refreshFailedMessage(queryClient, messageId),
  });
}
