import { fetchConversationList } from '../queries';
import { getSupabaseClient } from '@/shared/lib/supabase/client';

jest.mock('@/shared/lib/supabase/client', () => ({ getSupabaseClient: jest.fn() }));

function queryResult(data: unknown) {
  const query = Object.assign(Promise.resolve({ data, error: null }), {
    select: jest.fn(), in: jest.fn(), is: jest.fn(), order: jest.fn(), limit: jest.fn(), abortSignal: jest.fn(),
  });
  for (const method of [query.select, query.in, query.is, query.order, query.limit, query.abortSignal]) {
    method.mockReturnValue(query);
  }
  return query;
}

it.each(['QUEUED', 'FAILED', 'UNDELIVERED'])('retains contact and group unread state with an outbound %s preview', async (status) => {
  const baseConversation = {
    status: 'OPEN', last_message_at: '2026-10-03T01:00:00Z', last_message_direction: 'OUTBOUND',
    owned_number_id: 'number', owned_numbers: null, conversation_reads: [], group_chat_participants: [],
  };
  const conversations = [
    { ...baseConversation, id: 'contact-thread', contact_id: 'contact', last_message_id: 'contact-message',
      is_group_chat: false, contacts: { id: 'contact', students: { first_name: 'Ada' } } },
    { ...baseConversation, id: 'group-thread', contact_id: null, last_message_id: 'group-message',
      is_group_chat: true, group_chat_id: 'group', group_chat_name: 'Study group', contacts: null },
  ];
  const messages = ['contact', 'group'].map((kind) => ({
    id: `${kind}-message`, conversation_id: `${kind}-thread`, body: 'Reply', direction: 'OUTBOUND', status,
    is_reaction: false, staff: { first_name: 'Grace' }, message_attachments: [],
  }));
  const rpc = jest.fn(() => queryResult(['contact-thread', 'group-thread']));
  jest.mocked(getSupabaseClient).mockReturnValue({
    from: jest.fn((table) => queryResult(table === 'conversations' ? conversations : messages)), rpc,
  } as unknown as ReturnType<typeof getSupabaseClient>);

  const result = await fetchConversationList();
  expect(result).toHaveLength(2);
  expect(result.every((conversation) => conversation.unreadCount === 1)).toBe(true);
  expect(result.every((conversation) => conversation.latestMessage?.preview?.direction === 'OUTBOUND')).toBe(true);
  expect(rpc).toHaveBeenCalledWith('get_unread_message_conversation_ids', {
    p_conversation_ids: ['contact-thread', 'group-thread'],
  });
});

it('shows System for an automated outbound conversation preview', async () => {
  const conversations = [{
    id: 'contact-thread',
    status: 'OPEN',
    last_message_at: '2026-10-03T01:00:00Z',
    last_message_id: 'contact-message',
    last_message_direction: 'OUTBOUND',
    owned_number_id: 'number',
    owned_numbers: { provider: 'IMESSAGE' },
    conversation_reads: [],
    group_chat_participants: [],
    contact_id: 'contact',
    is_group_chat: false,
    contacts: { id: 'contact', students: { first_name: 'Ada' } },
  }];
  const messages = [{
    id: 'contact-message',
    conversation_id: 'contact-thread',
    body: 'Your trial is booked',
    direction: 'OUTBOUND',
    status: 'QUEUED',
    is_reaction: false,
    imessage_temp_guid: null,
    staff: null,
    message_attachments: [],
  }];
  const rpc = jest.fn(() => queryResult([]));
  jest.mocked(getSupabaseClient).mockReturnValue({
    from: jest.fn((table) => queryResult(table === 'conversations' ? conversations : messages)), rpc,
  } as unknown as ReturnType<typeof getSupabaseClient>);

  const [conversation] = await fetchConversationList();

  expect(conversation.latestMessage?.preview?.senderName).toBe('System');
});

it('exposes the assignee of an unread conversation', async () => {
  const conversations = [{
    id: 'contact-thread',
    status: 'OPEN',
    last_message_at: '2026-10-03T01:00:00Z',
    last_message_id: 'contact-message',
    last_message_direction: 'INBOUND',
    assigned_staff_id: 'ada',
    owned_number_id: 'number',
    owned_numbers: null,
    conversation_reads: [],
    group_chat_participants: [],
    contact_id: 'contact',
    is_group_chat: false,
    contacts: { id: 'contact', students: { first_name: 'Ada' } },
  }];
  const messages = [{
    id: 'contact-message',
    conversation_id: 'contact-thread',
    body: 'Hello',
    direction: 'INBOUND',
    status: 'RECEIVED',
    is_reaction: false,
    staff: null,
    message_attachments: [],
  }];
  const rpc = jest.fn(() => queryResult(['contact-thread']));
  jest.mocked(getSupabaseClient).mockReturnValue({
    from: jest.fn((table) => queryResult(table === 'conversations' ? conversations : messages)),
    rpc,
  } as unknown as ReturnType<typeof getSupabaseClient>);

  const [conversation] = await fetchConversationList();

  expect(conversation).toMatchObject({
    kind: 'contact',
    assignedStaffId: 'ada',
    unreadConversationIds: ['contact-thread'],
    conversationIds: ['contact-thread'],
  });
});

it('keeps the assignee when the conversation is already read', async () => {
  const conversations = [{
    id: 'contact-thread',
    status: 'OPEN',
    last_message_at: '2026-10-03T01:00:00Z',
    last_message_id: 'contact-message',
    last_message_direction: 'INBOUND',
    assigned_staff_id: 'ada',
    owned_number_id: 'number',
    owned_numbers: null,
    conversation_reads: [],
    group_chat_participants: [],
    contact_id: 'contact',
    is_group_chat: false,
    contacts: { id: 'contact', students: { first_name: 'Ada' } },
  }];
  const messages = [{
    id: 'contact-message',
    conversation_id: 'contact-thread',
    body: 'Hello',
    direction: 'INBOUND',
    status: 'RECEIVED',
    is_reaction: false,
    staff: null,
    message_attachments: [],
  }];
  jest.mocked(getSupabaseClient).mockReturnValue({
    from: jest.fn((table) => queryResult(table === 'conversations' ? conversations : messages)),
    rpc: jest.fn(() => queryResult([])),
  } as unknown as ReturnType<typeof getSupabaseClient>);

  const [conversation] = await fetchConversationList();

  expect(conversation).toMatchObject({
    assignedStaffId: 'ada',
    unreadCount: 0,
    conversationIds: ['contact-thread'],
  });
});

it('puts a pending text thread above newer ordinary messages without changing unread state', async () => {
  const base = {
    status: 'OPEN', last_message_direction: 'INBOUND', owned_number_id: 'number',
    owned_numbers: null, conversation_reads: [], group_chat_participants: [], is_group_chat: false,
  };
  const normal = {
    ...base, id: 'normal', contact_id: 'first', contacts: { id: 'first' },
    last_message_id: 'inbound', last_message_at: '2026-11-04T00:00:00Z', scheduled_message_at: null,
  };
  const scheduled = {
    ...base, id: 'scheduled', contact_id: 'second', contacts: { id: 'second' },
    last_message_id: null, last_message_at: null, scheduled_message_at: '2026-11-11T21:30:00Z',
  };
  jest.mocked(getSupabaseClient).mockReturnValue({
    from: jest.fn((table) => queryResult(table === 'conversations' ? [normal, scheduled] : [])),
    rpc: jest.fn(() => queryResult(['normal'])),
  } as unknown as ReturnType<typeof getSupabaseClient>);

  const results = await fetchConversationList();
  expect(results.map(({ scheduledMessageAt, unreadCount }) => [scheduledMessageAt ?? null, unreadCount]))
    .toEqual([['2026-11-11T21:30:00Z', 0], [null, 1]]);
  expect(results[0].latestMessage).toBeNull();
});
