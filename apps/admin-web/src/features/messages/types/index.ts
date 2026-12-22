import type { Tables } from '@altitutor/shared';

/**
 * Type for conversation returned by useConversations query
 * Represents a conversation with all its related data (contacts, reads, etc.)
 */
export type ConversationWithRelations = {
  id: string;
  status: string;
  last_message_at: string | null;
  last_message_id: string | null;
  assigned_staff_id: string | null;
  contact_id: string | null;
  owned_number_id: string;
  is_group_chat: boolean;
  group_chat_id: string | null;
  group_chat_name: string | null;
  contacts: {
    id: string;
    phone_e164: string | null;
    email?: string | null;
    contact_type: string;
    student_id?: string | null;
    parent_id?: string | null;
    staff_id?: string | null;
    students: Pick<Tables<'students'>, 'id' | 'first_name' | 'last_name'> | null;
    parents: {
      id: string;
      first_name: string;
      last_name: string;
      parents_students?: Array<{
        students: Pick<Tables<'students'>, 'id' | 'first_name' | 'last_name'>;
      }>;
    } | null;
    staff: Pick<Tables<'staff'>, 'id' | 'first_name' | 'last_name'> | null;
  } | null;
  owned_numbers: Pick<Tables<'owned_numbers'>, 'id' | 'phone_e164' | 'label'> | null;
  conversation_reads: Array<Pick<Tables<'conversation_reads'>, 'id' | 'last_read_message_id' | 'last_read_at'>>;
  messages?: { id: string; direction: string } | null;
};

/**
 * Sender type for owned numbers used in messaging
 */
export type Sender = {
  id: string;
  phone_e164: string | null;
  alphanumeric_sender_id: string | null;
  sender_type: 'PHONE' | 'ALPHANUMERIC';
  label: string | null;
  is_default: boolean;
  provider: 'TWILIO' | 'IMESSAGE' | null;
};

export type ConversationMessagePreview = {
  senderName: string;
  text: string;
  failed?: boolean;
  /** INBOUND is from the contact. OUTBOUND is to the contact. */
  direction: 'INBOUND' | 'OUTBOUND';
};

export type ConversationLatestMessage = {
  id: string;
  direction: string;
  /** False when the newest activity is a tapback rather than a real inbound message. */
  countsAsUnreplied: boolean;
  preview: ConversationMessagePreview | null;
};

/**
 * Aggregated conversation type - groups multiple conversations by contact
 */
export type AggregatedConversation = {
  contactId: string;
  contact: ConversationWithRelations['contacts'];
  conversations: Array<{
    id: string;
    owned_number_id: string;
    owned_number: Pick<Tables<'owned_numbers'>, 'id' | 'phone_e164' | 'label'> | null;
    last_message_at: string | null;
    last_message_id: string | null;
    last_message: { id: string; direction: string } | null;
    status: string;
    needs_follow_up: boolean;
    assigned_staff_id?: string | null;
  }>;
  latestMessageAt: string | null;
  scheduledMessageAt?: string | null;
  latestMessage: ConversationLatestMessage | null;
  unreadCount: number;
  unreadConversationIds: string[];
  hasAllContactRoutes?: boolean;
  conversationIds: string[];
  assignedStaffId: string | null;
};

export type GroupConversation = {
  kind: 'group';
  conversationId: string;
  groupChatId: string;
  groupName: string | null;
  participantNames: string[];
  ownedNumberId: string;
  latestMessageAt: string | null;
  scheduledMessageAt?: string | null;
  latestMessage: ConversationLatestMessage | null;
  unreadCount: number;
  unreadConversationIds: string[];
  conversationIds: string[];
  assignedStaffId: string | null;
};

export type ContactConversationSelection = {
  kind: 'contact';
  contactId: string;
  destinationAddress?: string;
  senderId?: string;
};

export type GroupConversationSelection = {
  kind: 'group';
  conversationId: string;
};

export type ConversationSelection =
  | ContactConversationSelection
  | GroupConversationSelection;

export type ConversationListItem =
  | (AggregatedConversation & { kind: 'contact' })
  | GroupConversation;

export function isGroupConversation(
  item: ConversationListItem
): item is GroupConversation {
  return item.kind === 'group';
}

export function isContactConversation(
  item: ConversationListItem
): item is AggregatedConversation & { kind: 'contact' } {
  return item.kind === 'contact';
}

export function getConversationSelectionKey(selection: ConversationSelection): string {
  switch (selection.kind) {
    case 'contact':
      return `contact:${selection.contactId}`;
    case 'group':
      return `group:${selection.conversationId}`;
    default: {
      const exhaustive: never = selection;
      return exhaustive;
    }
  }
}
