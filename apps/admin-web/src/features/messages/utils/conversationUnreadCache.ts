export type ConversationUnreadTarget =
  | { contactId: string }
  | { conversationId: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function conversationIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

function itemMatchesUnreadTarget(
  item: Record<string, unknown>,
  target: ConversationUnreadTarget
): boolean {
  if ('contactId' in target) {
    return item.contactId === target.contactId && item.kind !== 'group';
  }

  if (item.kind === 'group') {
    return item.conversationId === target.conversationId;
  }

  if (Array.isArray(item.conversations)) {
    return item.conversations.some(
      (conversation) => isRecord(conversation) && conversation.id === target.conversationId
    );
  }

  return item.conversationId === target.conversationId || item.id === target.conversationId;
}

export function findUnreadCacheEntry(
  items: unknown,
  target: ConversationUnreadTarget
): { unreadCount: number } | null {
  if (!Array.isArray(items)) return null;
  const match = items.find((item) => isRecord(item) && itemMatchesUnreadTarget(item, target));
  if (!isRecord(match)) return null;
  return { unreadCount: Number(match.unreadCount) || 0 };
}

function updatedUnreadIds(
  previousIds: string[],
  affectedIds: string[],
  unread: boolean,
): string[] {
  if (unread) return [...new Set([...previousIds, ...affectedIds])];
  const affected = new Set(affectedIds);
  return previousIds.filter(id => !affected.has(id));
}

function affectedConversationIds(item: Record<string, unknown>, target: ConversationUnreadTarget): string[] {
  return 'contactId' in target ? conversationIds(item.conversationIds) : [target.conversationId];
}

export function applyUnreadToCachedConversations(
  items: unknown,
  target: ConversationUnreadTarget,
  unread: boolean
): unknown {
  if (!Array.isArray(items)) return items;

  return items.map((item) => {
    if (!isRecord(item) || !itemMatchesUnreadTarget(item, target)) return item;
    const previousIds = conversationIds(item.unreadConversationIds);
    // Marking unread removes read markers for these routes. Keep that intent
    // in the same snapshot the assignment preflight uses while the list refetches.
    const nextIds = updatedUnreadIds(previousIds, affectedConversationIds(item, target), unread);
    const nextUnreadCount = unread ? Math.max(1, nextIds.length) : nextIds.length;
    if (item.unreadCount === nextUnreadCount && nextIds.length === previousIds.length &&
        nextIds.every((id, index) => id === previousIds[index])) return item;
    return {
      ...item,
      unreadCount: nextUnreadCount,
      unreadConversationIds: nextIds,
      ...(unread && item.kind !== 'group' && nextIds.length > previousIds.length
        ? { unreadIdsAreOptimistic: true }
        : {}),
    };
  });
}

export function unreadBadgeDeltaForCache(
  items: unknown,
  target: ConversationUnreadTarget,
  unread: boolean
): number | undefined {
  if (!Array.isArray(items)) return undefined;

  const match = items.find((item) => isRecord(item) && itemMatchesUnreadTarget(item, target));
  if (!isRecord(match)) return undefined;

  if (match.kind === 'group') return 0;
  // A read route's presence does not prove that removing its read marker
  // makes it eligible for the global count. Optimistic IDs express UI intent.
  if (unread || match.unreadIdsAreOptimistic === true) return undefined;
  const previousIds = conversationIds(match.unreadConversationIds);
  if ('conversationId' in target) return previousIds.includes(target.conversationId) ? -1 : 0;
  if (match.hasAllContactRoutes !== true) return undefined;
  return 0 - previousIds.length;
}
