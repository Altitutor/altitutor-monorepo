import {
  applyUnreadToCachedConversations,
  unreadBadgeDeltaForCache,
} from '../conversationUnreadCache';

const contactA = {
  kind: 'contact',
  contactId: 'c-1',
  unreadCount: 2,
  unreadConversationIds: ['conv-a', 'conv-b'],
  conversationIds: ['conv-a', 'conv-b'],
  hasAllContactRoutes: true,
  conversations: [{ id: 'conv-a' }, { id: 'conv-b' }],
};
const group = {
  kind: 'group',
  conversationId: 'g-1',
  unreadCount: 1,
};

describe('conversation unread cache', () => {
  it('marks a contact as read without changing other rows', () => {
    expect(
      applyUnreadToCachedConversations([contactA, group], { contactId: 'c-1' }, false)
    ).toEqual([
      { ...contactA, unreadCount: 0, unreadConversationIds: [] },
      group,
    ]);
  });

  it('marks a nested contact conversation as unread', () => {
    const readContact = { ...contactA, unreadCount: 0, unreadConversationIds: [] };
    expect(
      applyUnreadToCachedConversations([readContact, group], { conversationId: 'conv-b' }, true)
    ).toEqual([
      { ...readContact, unreadCount: 1, unreadConversationIds: ['conv-b'], unreadIdsAreOptimistic: true },
      group,
    ]);
  });

  it('marks all contact routes unread before the inbox refetch', () => {
    const readContact = { ...contactA, unreadCount: 0, unreadConversationIds: [] };
    expect(applyUnreadToCachedConversations([readContact], { contactId: 'c-1' }, true))
      .toEqual([{ ...contactA, unreadIdsAreOptimistic: true }]);
  });

  it('keeps a sibling route unread when marking one route read', () => {
    expect(applyUnreadToCachedConversations([contactA], { conversationId: 'conv-b' }, false))
      .toEqual([{ ...contactA, unreadCount: 1, unreadConversationIds: ['conv-a'] }]);
  });

  it('computes the navbar badge delta from the current unread state', () => {
    expect(unreadBadgeDeltaForCache([contactA, group], { contactId: 'c-1' }, false)).toBe(-2);
    expect(unreadBadgeDeltaForCache([contactA, group], { conversationId: 'conv-a' }, false)).toBe(-1);
    expect(unreadBadgeDeltaForCache([contactA, group], { contactId: 'c-1' }, true)).toBeUndefined();
    expect(unreadBadgeDeltaForCache(
      [{ ...contactA, unreadCount: 0, unreadConversationIds: [] }], { contactId: 'c-1' }, true,
    )).toBeUndefined();
    expect(unreadBadgeDeltaForCache(
      [{ ...contactA, unreadIdsAreOptimistic: true }], { contactId: 'c-1' }, false,
    )).toBeUndefined();
    expect(unreadBadgeDeltaForCache(
      [{ ...group, unreadConversationIds: ['g-1'] }], { conversationId: 'g-1' }, false,
    )).toBe(0);
  });
});
