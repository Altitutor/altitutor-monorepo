/**
 * Centralized query key factory for messages feature
 * Ensures consistent query key structure across the application
 */
export const messagesKeys = {
  all: ['messages'] as const,
  conversations: () => [...messagesKeys.all, 'conversations'] as const,
  unreadCount: () => [...messagesKeys.all, 'unread-count'] as const,
  conversationsByContactBase: () => [...messagesKeys.all, 'conversations-by-contact'] as const,
  conversationsByContact: (ownedNumberId?: string | null) =>
    [...messagesKeys.conversationsByContactBase(), ownedNumberId ?? 'all'] as const,
  conversation: (id: string) => [...messagesKeys.all, 'conversation', id] as const,
  conversationInfo: (id: string) => [...messagesKeys.all, 'conversation-info', id] as const,
  conversationContact: (id: string) => ['contact', id] as const,
  conversationSubjects: (id: string, type: 'student' | 'staff') => ['contact-subjects', id, type] as const,
  conversationClasses: (id: string) => [...messagesKeys.all, 'conversation-classes', id] as const,
  messages: (conversationId: string) => [...messagesKeys.all, 'messages', conversationId] as const,
  messagesForContactBase: (contactId: string) =>
    [...messagesKeys.all, 'messages-for-contact', contactId] as const,
  messagesForContact: (contactId: string, ownedNumberId?: string | null) =>
    [...messagesKeys.messagesForContactBase(contactId), ownedNumberId ?? 'all'] as const,
  retryPreview: (messageId: string) => [...messagesKeys.all, 'retry-preview', messageId] as const,
  retainedMessage: (messageId?: string | null) => [...messagesKeys.all, 'retained-message', messageId] as const,
  lastInboundOwnedNumber: (contactId: string) =>
    [...messagesKeys.all, 'last-inbound-owned-number', contactId] as const,
  templates: () => [...messagesKeys.all, 'templates'] as const,
  studentClasses: (studentId: string) => [...messagesKeys.all, 'student-classes', studentId] as const,
  staffClasses: (staffId: string) => [...messagesKeys.all, 'staff-classes', staffId] as const,
  contactId: (relatedId: string, type: 'student' | 'staff' | 'parent') =>
    [...messagesKeys.all, 'contact-id', relatedId, type] as const,
  conversationForRelated: (relatedId: string, type: 'student' | 'staff' | 'parent') =>
    [...messagesKeys.all, 'conversation-for-related', relatedId, type] as const,
};

export function isFailureDetailQuery(key: readonly unknown[], messageIds: readonly string[]) {
  return key[0] === messagesKeys.all[0]
    && (key[1] === messagesKeys.retryPreview('')[1] || key[1] === messagesKeys.retainedMessage()[1])
    && typeof key[2] === 'string' && messageIds.includes(key[2]);
}















