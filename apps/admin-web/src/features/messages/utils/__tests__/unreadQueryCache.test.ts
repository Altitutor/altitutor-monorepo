import { QueryClient } from '@tanstack/react-query';
import { messagesKeys } from '../../api/queryKeys';
import { findUnreadCacheEntry } from '../conversationUnreadCache';
import {
  applyOptimisticUnread,
  markUnreadQueriesStale,
} from '../unreadQueryCache';

const listKey = [...messagesKeys.conversationsByContact(null), 'including-groups'] as const;

const unreadContact = {
  kind: 'contact' as const,
  contactId: 'c-1',
  unreadCount: 1,
  conversationIds: ['conv-a'],
  unreadConversationIds: ['conv-a'],
  conversations: [{ id: 'conv-a' }],
};

describe('unread query cache', () => {
  it('decrements the navbar by one route and keeps the unread sibling in each cached view', async () => {
    const qc = new QueryClient();
    const filteredKey = [...messagesKeys.conversationsByContact('sender-b'), 'including-groups'] as const;
    const bothRoutes = {
      ...unreadContact,
      unreadCount: 2,
      conversationIds: ['conv-a', 'conv-b'],
      unreadConversationIds: ['conv-a', 'conv-b'],
      conversations: [{ id: 'conv-a' }, { id: 'conv-b' }],
    };
    const sibling = {
      ...unreadContact,
      conversationIds: ['conv-b'],
      unreadConversationIds: ['conv-b'],
      conversations: [{ id: 'conv-b' }],
    };
    qc.setQueryData(filteredKey, [sibling]);
    qc.setQueryData(listKey, [bothRoutes]);
    qc.setQueryData(messagesKeys.unreadCount(), 2);

    await applyOptimisticUnread(qc, { conversationId: 'conv-a' }, false);
    markUnreadQueriesStale(qc);

    expect(qc.getQueryData(messagesKeys.unreadCount())).toBe(1);
    expect(qc.getQueryData(listKey)).toEqual([{ ...bothRoutes, unreadCount: 1, unreadConversationIds: ['conv-b'] }]);
    expect(qc.getQueryData(filteredKey)).toEqual([sibling]);
  });

  it('uses the all-sender snapshot before a filtered row for a contact-wide action', async () => {
    const qc = new QueryClient();
    const filteredKey = [...messagesKeys.conversationsByContact('sender-a'), 'including-groups'] as const;
    qc.setQueryData(filteredKey, [unreadContact]);
    qc.setQueryData(listKey, [{
      ...unreadContact,
      unreadCount: 2,
      conversationIds: ['conv-a', 'conv-b'],
      unreadConversationIds: ['conv-a', 'conv-b'],
      conversations: [{ id: 'conv-a' }, { id: 'conv-b' }],
    }]);
    qc.setQueryData(messagesKeys.unreadCount(), 5);

    await applyOptimisticUnread(qc, { contactId: 'c-1' }, false);

    expect(qc.getQueryData(messagesKeys.unreadCount())).toBe(3);
    expect(qc.getQueryData(filteredKey)).toEqual([{ ...unreadContact, unreadCount: 0, unreadConversationIds: [] }]);
  });

  it('keeps the optimistic read state when settlement does not refetch', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(listKey, [unreadContact]);
    qc.setQueryData(messagesKeys.unreadCount(), 3);

    await applyOptimisticUnread(qc, { contactId: 'c-1' }, false);
    markUnreadQueriesStale(qc);

    expect(findUnreadCacheEntry(qc.getQueryData(listKey), { contactId: 'c-1' })).toEqual({
      unreadCount: 0,
    });
    expect(qc.getQueryData(messagesKeys.unreadCount())).toBe(2);
  });

  it('lets a refetch of stale server data snap the optimistic row back', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const serverRow = { ...unreadContact };
    qc.setQueryData(listKey, [serverRow]);
    await qc.fetchQuery({
      queryKey: listKey,
      queryFn: async () => [{ ...serverRow }],
    });

    await applyOptimisticUnread(qc, { contactId: 'c-1' }, false);
    expect(findUnreadCacheEntry(qc.getQueryData(listKey), { contactId: 'c-1' })?.unreadCount).toBe(0);

    await qc.invalidateQueries({
      queryKey: messagesKeys.conversationsByContactBase(),
      refetchType: 'all',
    });

    expect(findUnreadCacheEntry(qc.getQueryData(listKey), { contactId: 'c-1' })?.unreadCount).toBe(1);
  });
});
