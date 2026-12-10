import { randomUUID } from 'node:crypto';
import { act, renderHook } from '@testing-library/react';
import { useAuthStore, type User } from '@/shared/lib/supabase/auth';
import { getMessagingDraftKey, useMessagingUiStore, usePersistedConversationDraft } from '../messagingUiStore';

describe('getMessagingDraftKey', () => {
  it('keys contact drafts by contact id', () => {
    expect(getMessagingDraftKey({ kind: 'contact', contactId: 'c-1' })).toBe('contact:c-1');
  });

  it('returns null when the contact id is missing', () => {
    expect(getMessagingDraftKey({ kind: 'contact', contactId: null })).toBeNull();
  });

  it('keys group drafts by conversation id', () => {
    expect(getMessagingDraftKey({ kind: 'group', conversationId: 'g-1' })).toBe('group:g-1');
  });
});

describe('messaging list filters', () => {
  afterEach(() => {
    useMessagingUiStore.setState({
      filters: {
        dropdown: { listFilter: 'all', ownedNumberFilter: null },
        page: { listFilter: 'all', ownedNumberFilter: null },
      },
    });
  });

  it('keeps header dropdown filters independent from the messages page', () => {
    const { setListFilter, setOwnedNumberFilter } = useMessagingUiStore.getState();
    setListFilter('dropdown', 'unread');
    setOwnedNumberFilter('dropdown', 'num-1');
    setListFilter('page', 'unreplied');

    const { filters } = useMessagingUiStore.getState();
    expect(filters.dropdown).toEqual({ listFilter: 'unread', ownedNumberFilter: 'num-1' });
    expect(filters.page).toEqual({ listFilter: 'unreplied', ownedNumberFilter: null });
  });
});

test('restores the persisted draft when the composer mounts without the messages dropdown', () => {
  sessionStorage.setItem('admin-messaging-ui', JSON.stringify({
    state: { drafts: { 'contact:fixture': 'Restored text' } },
    version: 0,
  }));

  const { result } = renderHook(() => usePersistedConversationDraft('contact:fixture'));

  expect(result.current.draft).toBe('Restored text');
  useMessagingUiStore.persist.clearStorage();
});

test('keeps an imported draft and its routing with its actor across account changes', () => {
  const key = 'contact:fictional-agent-draft';
  const route = {
    senderId: 'fictional-sender',
    destinationAddress: '+61491570162',
    recipient: { contactId: 'fictional-contact', studentId: 'fictional-student', parentId: null, staffId: null },
  };
  const signIn = (id: string) => {
    useAuthStore.setState({ user: { id } as User, loading: false });
  };

  signIn('first-actor');
  useMessagingUiStore.getState().importAgentDraft(key, 'first-actor', 'Private draft', route);
  const { result } = renderHook(() => usePersistedConversationDraft(key));
  expect(result.current.draft).toBe('Private draft');
  expect(result.current.routing).toEqual({ ...route, agentActor: 'first-actor' });
  act(() => result.current.onDraftChange('Private edited draft', {
    senderId: route.senderId, destinationAddress: route.destinationAddress,
  }));
  expect(result.current.routing?.recipient).toEqual(route.recipient);

  act(() => signIn('second-actor'));
  expect(result.current.draft).toBe('');
  expect(result.current.routing).toBeUndefined();
  act(() => result.current.onDraftChange('Ordinary draft'));

  act(() => signIn('first-actor'));
  expect(result.current.draft).toBe('Private edited draft');
  expect(result.current.routing).toEqual({ ...route, agentActor: 'first-actor' });
  act(() => useMessagingUiStore.getState().importAgentDraft(key, 'first-actor', 'Replacement draft', route));
  expect(result.current.draft).toBe('Replacement draft');
  act(() => result.current.onDraftClear());

  act(() => signIn('second-actor'));
  expect(result.current.draft).toBe('Ordinary draft');
  act(() => result.current.onDraftClear());
  act(() => useAuthStore.setState({ user: null, loading: true }));
  useMessagingUiStore.persist.clearStorage();
});

test('isolates ordinary drafts when another account opens its first Agent draft', () => {
  const key = 'contact:first-import';
  const signIn = (id: string) => useAuthStore.setState({ user: { id } as User, loading: false });
  signIn('one');
  const { result } = renderHook(() => usePersistedConversationDraft(key));
  act(() => result.current.onDraftChange('Ordinary draft from one'));
  act(() => signIn('two'));
  expect(result.current.draft).toBe('');
  act(() => useMessagingUiStore.getState().importAgentDraft(key, 'two', 'First import for two', {
    senderId: 'sender', destinationAddress: null,
  }));
  expect(result.current.draft).toBe('First import for two');
  act(() => signIn('one'));
  expect(result.current.draft).toBe('Ordinary draft from one');
  act(() => result.current.onDraftClear());
  act(() => useAuthStore.setState({ user: null, loading: true }));
  useMessagingUiStore.persist.clearStorage();
});

test('restores an Agent Send identity after losing the response and remounting', async () => {
  if (!globalThis.crypto.randomUUID) {
    Object.defineProperty(globalThis.crypto, 'randomUUID', { configurable: true, value: randomUUID });
  }
  const key = 'contact:send-replay';
  useAuthStore.setState({ user: { id: 'send-actor' } as User, loading: false });
  useMessagingUiStore.getState().importAgentDraft(key, 'send-actor', 'Reviewed text', {
    senderId: 'sender', destinationAddress: null,
  });
  const first = renderHook(() => usePersistedConversationDraft(key));
  let requestIds: ReturnType<typeof first.result.current.prepareSendRequest> = undefined;
  const request = {
    body: 'Reviewed text',
    selectedSenderId: 'sender',
    draftActor: 'send-actor',
    linkCopyBody: 'https://example.test/fictional',
    scheduledAt: '2030-02-03T09:00:00Z',
    attachments: [{ storageUrl: 'fictional/attachment.pdf', filename: 'attachment.pdf', mimeType: 'application/pdf', sizeBytes: 42 }],
  };
  act(() => { requestIds = first.result.current.prepareSendRequest('unanswered request', request); });
  expect(requestIds).toBeDefined();
  first.unmount();
  const previousStorage = sessionStorage.getItem('admin-messaging-ui');
  useMessagingUiStore.setState({ draftSendAttempts: {} });
  sessionStorage.setItem('admin-messaging-ui', previousStorage!);
  await act(async () => { await useMessagingUiStore.persist.rehydrate(); });
  const second = renderHook(() => usePersistedConversationDraft(key));
  expect(second.result.current.pendingAttempt).toEqual({
    fingerprint: 'unanswered request', ids: requestIds, payload: request,
  });
  act(() => expect(second.result.current.prepareSendRequest('unanswered request', request)).toEqual(requestIds));
  act(() => useAuthStore.setState({ user: { id: 'other-actor' } as User, loading: false }));
  expect(second.result.current.pendingAttempt).toBeUndefined();
  act(() => useAuthStore.setState({ user: { id: 'send-actor' } as User, loading: false }));
  act(() => second.result.current.onDraftClear());
  expect(Object.keys(useMessagingUiStore.getState().draftSendAttempts)).toHaveLength(0);
  act(() => useAuthStore.setState({ user: null, loading: true }));
  useMessagingUiStore.persist.clearStorage();
});
