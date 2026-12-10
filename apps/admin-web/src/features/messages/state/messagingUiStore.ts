'use client';

import { useEffect } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { AgentDraftRecipient } from '../agent-draft';
import type { ConversationSelection } from '../types';
import { useAuthStore } from '@/shared/lib/supabase/auth';

export type ConversationListFilter = 'all' | 'unread' | 'unreplied' | 'to_follow_up';
export type MessagingFilterScope = 'dropdown' | 'page' | `tab:${string}`;
export type DraftRouting = {
  senderId: string;
  destinationAddress: string | null;
  recipient?: AgentDraftRecipient;
  agentActor?: string;
};

type MessagingListFilters = {
  listFilter: ConversationListFilter;
  ownedNumberFilter: string | null;
};

const EMPTY_LIST_FILTERS: MessagingListFilters = {
  listFilter: 'all',
  ownedNumberFilter: null,
};

type MessagingUiState = {
  dropdownView: 'list' | 'thread';
  dropdownSelection: ConversationSelection | null;
  filters: Record<MessagingFilterScope, MessagingListFilters>;
  drafts: Record<string, string>;
  draftRouting: Record<string, DraftRouting>;
  setDropdownView: (view: 'list' | 'thread') => void;
  setDropdownSelection: (selection: ConversationSelection | null) => void;
  setListFilter: (scope: MessagingFilterScope, filter: ConversationListFilter) => void;
  setOwnedNumberFilter: (scope: MessagingFilterScope, ownedNumberId: string | null) => void;
  setDraft: (key: string, text: string, routing?: DraftRouting) => void;
  clearDraft: (key: string) => void;
  importAgentDraft: (key: string, actor: string, text: string, routing: DraftRouting) => void;
};

const sessionStorageImpl = {
  getItem: (name: string) => {
    if (typeof window === 'undefined') return null;
    return sessionStorage.getItem(name);
  },
  setItem: (name: string, value: string) => {
    if (typeof window === 'undefined') return;
    sessionStorage.setItem(name, value);
  },
  removeItem: (name: string) => {
    if (typeof window === 'undefined') return;
    sessionStorage.removeItem(name);
  },
};

export function getMessagingDraftKey(
  selection: ConversationSelection | { kind: 'contact'; contactId: string | null } | null
): string | null {
  if (!selection) return null;
  if (selection.kind === 'contact') {
    return selection.contactId ? `contact:${selection.contactId}` : null;
  }
  return `group:${selection.conversationId}`;
}

const actorDraftKey = (key: string, actor: string) => `agent:${actor}:${key}`;

export function currentMessageDraftKey(drafts: MessagingUiState['drafts'], key: string, actor: string | null) {
  const scoped = actor ? actorDraftKey(key, actor) : null;
  return scoped && Object.hasOwn(drafts, scoped) ? scoped : key;
}

export const useMessagingUiStore = create<MessagingUiState>()(
  persist(
    (set) => ({
      dropdownView: 'list',
      dropdownSelection: null,
      filters: {
        dropdown: { ...EMPTY_LIST_FILTERS },
        page: { ...EMPTY_LIST_FILTERS },
      },
      drafts: {},
      draftRouting: {},
      setDropdownView: (dropdownView) => set({ dropdownView }),
      setDropdownSelection: (dropdownSelection) => set({ dropdownSelection }),
      setListFilter: (scope, listFilter) =>
        set((state) => ({
          filters: {
            ...state.filters,
            [scope]: { ...(state.filters[scope] ?? EMPTY_LIST_FILTERS), listFilter },
          },
        })),
      setOwnedNumberFilter: (scope, ownedNumberFilter) =>
        set((state) => ({
          filters: {
            ...state.filters,
            [scope]: { ...(state.filters[scope] ?? EMPTY_LIST_FILTERS), ownedNumberFilter },
          },
        })),
      setDraft: (key, text, routing) =>
        set((state) => {
          const previous = state.draftRouting[key];
          if ((state.drafts[key] ?? '') === text &&
            (!routing || (routing.senderId === previous?.senderId &&
              routing.destinationAddress === previous?.destinationAddress))) return state;
          const draftRouting = { ...state.draftRouting };
          if (!text.trim() && !previous?.agentActor) delete draftRouting[key];
          else if (routing) draftRouting[key] = {
            ...routing,
            ...(previous?.agentActor && { agentActor: previous.agentActor, recipient: previous.recipient }),
          };
          return { drafts: { ...state.drafts, [key]: text }, draftRouting };
        }),
      importAgentDraft: (key, actor, text, routing) =>
        set((state) => {
          const scoped = actorDraftKey(key, actor);
          const drafts = { ...state.drafts, [scoped]: text };
          const draftRouting = { ...state.draftRouting, [scoped]: { ...routing, agentActor: actor } };
          if (currentMessageDraftKey(state.drafts, key, actor) === key) {
            delete drafts[key];
            delete draftRouting[key];
          }
          return { drafts, draftRouting };
        }),
      clearDraft: (key) =>
        set((state) => {
          if (!(key in state.drafts)) return state;
          const rest = { ...state.drafts };
          const draftRouting = { ...state.draftRouting };
          delete rest[key];
          delete draftRouting[key];
          return { drafts: rest, draftRouting };
        }),
    }),
    {
      name: 'admin-messaging-ui',
      storage: createJSONStorage(() => sessionStorageImpl),
      skipHydration: true,
      partialize: (state) => ({
        dropdownView: state.dropdownView,
        dropdownSelection: state.dropdownSelection,
        filters: state.filters,
        drafts: state.drafts,
        draftRouting: state.draftRouting,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<MessagingUiState>;
        return {
          ...currentState,
          ...persisted,
          filters: {
            ...persisted.filters,
            dropdown: { ...EMPTY_LIST_FILTERS, ...persisted.filters?.dropdown },
            page: { ...EMPTY_LIST_FILTERS, ...persisted.filters?.page },
          },
        };
      },
    }
  )
);

export function useMessagingUiHydration() {
  useEffect(() => {
    if (!useMessagingUiStore.persist.hasHydrated()) void useMessagingUiStore.persist.rehydrate();
  }, []);
}

export function useMessagingListFilters(scope: MessagingFilterScope) {
  useMessagingUiHydration();
  const listFilter = useMessagingUiStore((s) => s.filters[scope]?.listFilter ?? 'all');
  const ownedNumberFilter = useMessagingUiStore((s) => s.filters[scope]?.ownedNumberFilter ?? null);
  const setListFilter = useMessagingUiStore((s) => s.setListFilter);
  const setOwnedNumberFilter = useMessagingUiStore((s) => s.setOwnedNumberFilter);

  return {
    listFilter,
    ownedNumberFilter,
    setListFilter: (filter: ConversationListFilter) => setListFilter(scope, filter),
    setOwnedNumberFilter: (ownedNumberId: string | null) => setOwnedNumberFilter(scope, ownedNumberId),
  };
}

export function usePersistedConversationDraft(draftKey: string | null) {
  useMessagingUiHydration();
  const actor = useAuthStore((s) => s.loading ? null : s.user?.id ?? null);
  const key = useMessagingUiStore((s) => draftKey ? currentMessageDraftKey(s.drafts, draftKey, actor) : null);
  const draft = useMessagingUiStore((s) => (key ? (s.drafts[key] ?? '') : ''));
  const routing = useMessagingUiStore((s) => key ? s.draftRouting[key] : undefined);
  const setDraft = useMessagingUiStore((s) => s.setDraft);
  const clearDraft = useMessagingUiStore((s) => s.clearDraft);

  return {
    draft,
    routing,
    onDraftChange: (text: string, nextRouting?: DraftRouting) => {
      if (key) setDraft(key, text, nextRouting);
    },
    onDraftClear: () => {
      if (key) clearDraft(key);
    },
  };
}
