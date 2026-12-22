import type { QueryClient } from '@tanstack/react-query';
import { messagesKeys } from '../api/queryKeys';
import {
  applyUnreadToCachedConversations,
  unreadBadgeDeltaForCache,
  type ConversationUnreadTarget,
} from './conversationUnreadCache';

export type UnreadCacheSnapshot = {
  previousLists: Array<readonly [unknown, unknown]>;
  previousUnread: number | undefined;
  refreshBadge: boolean;
};

export async function applyOptimisticUnread(
  qc: QueryClient,
  target: ConversationUnreadTarget,
  unread: boolean
): Promise<UnreadCacheSnapshot> {
  await Promise.all([
    qc.cancelQueries({ queryKey: messagesKeys.conversationsByContactBase() }),
    qc.cancelQueries({ queryKey: messagesKeys.unreadCount() }),
    qc.cancelQueries({ queryKey: messagesKeys.conversations() }),
  ]);

  const previousLists = qc.getQueriesData({ queryKey: messagesKeys.conversationsByContactBase() });
  const previousUnread = qc.getQueryData<number>(messagesKeys.unreadCount());

  // A sender-filtered row may contain only some of the routes updated by a contact-wide action.
  const allSenderLists = qc.getQueriesData({ queryKey: messagesKeys.conversationsByContact() });
  let badgeDelta: number | undefined;
  for (const [, data] of [...allSenderLists, ...previousLists]) {
    const delta = unreadBadgeDeltaForCache(data, target, unread);
    if (delta === undefined) continue;
    badgeDelta = delta;
    break;
  }

  qc.setQueriesData(
    { queryKey: messagesKeys.conversationsByContactBase() },
    (old) => applyUnreadToCachedConversations(old, target, unread)
  );
  if (previousUnread !== undefined && badgeDelta !== undefined && badgeDelta !== 0) {
    qc.setQueryData(messagesKeys.unreadCount(), Math.max(0, previousUnread + badgeDelta));
  }

  return { previousLists, previousUnread, refreshBadge: badgeDelta === undefined || previousUnread === undefined };
}

export function restoreUnreadCache(qc: QueryClient, snapshot?: UnreadCacheSnapshot) {
  if (!snapshot) return;
  for (const [queryKey, data] of snapshot.previousLists) {
    qc.setQueryData(queryKey as readonly unknown[], data);
  }
  qc.setQueryData(messagesKeys.unreadCount(), snapshot.previousUnread);
}

/**
 * Preserve the optimistic list while refreshing the navbar when its delta
 * was unknown. Call after the read-marker write settles.
 */
export function markUnreadQueriesStale(qc: QueryClient, snapshot?: UnreadCacheSnapshot) {
  void qc.invalidateQueries({ queryKey: messagesKeys.conversations(), refetchType: 'none' });
  void qc.invalidateQueries({
    queryKey: messagesKeys.conversationsByContactBase(),
    refetchType: 'none',
  });
  void qc.invalidateQueries({
    queryKey: messagesKeys.unreadCount(),
    refetchType: snapshot?.refreshBadge ? 'active' : 'none',
  });
}
