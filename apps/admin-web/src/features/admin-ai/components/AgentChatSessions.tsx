'use client';

import { Chat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { JSONContent } from '@altitutor/ui';
import { z } from 'zod';
import { getOtherWorkspacePanes, requestAgentPane, type AgentPaneTarget } from '@/shared/components/pane-workspace/pane-routing';
import { readAgentToolParts, type AgentChatMessage } from '../chat-content';
import { readAgentPaneTarget } from '../navigation';
import type { AgentReasoningEffort } from '../reasoning';

const transport = new DefaultChatTransport<AgentChatMessage>({
  api: '/api/admin-ai/chat',
  prepareSendMessagesRequest({ id, messages, body }) {
    return { body: { ...body, threadId: id, message: messages.at(-1) } };
  },
});

type Prompt = {
  text: string;
  metadata: AgentChatMessage['metadata'];
  panes: ReturnType<typeof getOtherWorkspacePanes>;
};

type QueuedPrompt = Prompt & { id: number };
const MAX_QUEUED_PROMPTS = 10;

type Session = {
  chat: Chat<AgentChatMessage>;
  id: string;
  title: string;
  first_message: string;
  model: string;
  reasoning: AgentReasoningEffort | null;
  saved: boolean;
  running: boolean;
  queue: QueuedPrompt[];
  retry?: { document?: JSONContent; text: string; notice?: string; activity?: AgentChatMessage };
  approval?: string;
  pane?: AgentPaneTarget;
};

function setChatUrl(id: string, saved: boolean) {
  const url = new URL(location.href);
  url.searchParams.delete(saved ? 'draft' : 'thread');
  url.searchParams.set(saved ? 'thread' : 'draft', id);
  window.history.replaceState(null, '', url);
}

export function agentChatHref(id: string, saved: boolean) {
  return `/agent?${saved ? 'thread' : 'draft'}=${id}`;
}

function useSessions() {
  const [entries, setEntries] = useState(() => new Map<string, Session>());
  const current = useRef(entries);
  const active = useRef<string | null>(null);
  const nextPromptId = useRef(0);

  useEffect(() => () => {
    active.current = null;
    for (const { chat, running } of current.current.values()) {
      if (running) void chat.stop();
    }
    current.current.clear();
  }, []);

  function save(id: string, session: Session | null) {
    const next = new Map(current.current);
    if (session) next.set(id, session);
    else next.delete(id);
    // Settled saved chats can be loaded from the server when their local copy is evicted.
    const settled = [...next.values()].filter((entry) => entry.saved && !entry.running && !entry.pane && !entry.retry && !entry.queue.length && entry.id !== active.current);
    for (const entry of settled.slice(0, Math.max(0, settled.length - 12))) next.delete(entry.id);
    current.current = next;
    setEntries(next);
  }

  function canAffectView(id: string) {
    const url = new URL(location.href);
    return active.current === id && url.pathname === '/agent' &&
      (url.searchParams.get('thread') ?? url.searchParams.get('draft')) === id;
  }

  function createChat(id: string, messages: AgentChatMessage[]) {
    const existing = current.current.get(id);
    if (existing) return existing.chat;
    const chat = new Chat<AgentChatMessage>({
      id, messages, transport,
      onFinish({ message, messages: conversation, isAbort, isError, isDisconnect, finishReason }) {
        const session = current.current.get(id);
        if (!session || session.chat !== chat) return;
        const hasAnswer = message.parts.some((part) => part.type === 'text' && part.text.trim());
        const lastUser = conversation.findLastIndex(({ role }) => role === 'user');
        const user = conversation[lastUser];
        const approval = message.parts.some((part) =>
          'state' in part && part.state === 'output-available' &&
          z.object({ proposalId: z.uuid() }).safeParse(part.output).success);
        const pane = !isAbort && !isError && !isDisconnect ? readAgentPaneTarget(message.parts) : undefined;
        if (!approval && !pane && (isAbort || isError || isDisconnect || !hasAnswer)) {
          if (user) chat.messages = conversation.slice(0, lastUser);
          const { activities } = readAgentToolParts(message.parts);
          const notice = isAbort || isError || isDisconnect ? undefined
            : finishReason === 'length' ? 'The model reached its output limit before finishing. You can retry.'
            : activities.length ? 'The run ended after the tool calls below, before the model returned an answer. You can retry.'
            : 'The model returned an empty response. You can retry.';
          save(id, { ...session, running: false, retry: {
            document: user?.metadata?.document as JSONContent | undefined,
            text: user?.parts.find((part) => part.type === 'text')?.text ?? '',
            notice,
            activity: activities.length ? { id: message.id, role: 'assistant', metadata: { activities }, parts: [] } : undefined,
          } });
          return;
        }
        if (!hasAnswer) {
          chat.messages = conversation.map((entry) => entry.id === message.id
            ? { ...entry, parts: [{ type: 'text', text: approval ? 'I’ve prepared a change for your approval.' : `Requested a pane for ${pane?.title}.` }] }
            : entry);
        }
        const visible = canAffectView(id);
        save(id, {
          ...session, running: false, saved: true,
          approval: approval ? message.id : undefined,
          pane: visible ? undefined : pane,
        });
        if (visible) {
          if (!session.saved) setChatUrl(id, true);
          if (pane) requestAgentPane(pane);
        }
        if (!approval && session.queue.length) queueMicrotask(() => sendNextQueuedPrompt(id));
      },
    });
    return chat;
  }

  const attach = useCallback((id: string) => {
    active.current = id;
    return () => { if (active.current === id) active.current = null; };
  }, []);

  function detach(id: string) {
    if (active.current === id) active.current = null;
  }

  function send(chat: Chat<AgentChatMessage>, prompt: Prompt, session: Session) {
    save(chat.id, { ...session, running: true, retry: undefined, approval: undefined, pane: undefined });
    void chat.sendMessage({ text: prompt.text, metadata: prompt.metadata }, {
      body: {
        panes: prompt.panes,
        ...(!session.saved ? { modelProfileId: session.model || null, reasoningEffort: session.reasoning } : {}),
      },
    });
  }

  function submit(chat: Chat<AgentChatMessage>, prompt: Prompt, selection: {
    model: string; reasoning: AgentReasoningEffort | null; saved: boolean;
  }) {
    const { id } = chat;
    const previous = current.current.get(id);
    if (previous && (previous.running || previous.queue.length)) {
      if (previous.queue.length >= MAX_QUEUED_PROMPTS) return false;
      save(id, { ...previous, queue: [...previous.queue, { ...prompt, id: ++nextPromptId.current }] });
      return true;
    }
    const first_message = previous?.first_message ?? prompt.text;
    if (!selection.saved) setChatUrl(id, false);
    send(chat, prompt, {
      chat, id, ...selection, first_message,
      title: Array.from(first_message).slice(0, 100).join(''),
      running: true, queue: previous?.queue ?? [],
    });
    return true;
  }

  function sendNextQueuedPrompt(id: string, resume = false) {
    const session = current.current.get(id);
    const prompt = session?.queue[0];
    if (!session || !prompt || session.running || (!resume && (session.approval || session.retry))) return;
    send(session.chat, prompt, { ...session, queue: session.queue.slice(1) });
  }

  function discardQueuedPrompt(id: string, promptId: number) {
    const session = current.current.get(id);
    if (session) save(id, { ...session, queue: session.queue.filter((prompt) => prompt.id !== promptId) });
  }

  function showPane(id: string) {
    const session = current.current.get(id);
    if (!session?.pane || !canAffectView(id)) return;
    requestAgentPane(session.pane);
    save(id, { ...session, pane: undefined });
  }

  return { entries, createChat, attach, detach, submit, discardQueuedPrompt, sendNextQueuedPrompt, showPane, canAffectView, remove: (id: string) => save(id, null) };
}

const AgentSessions = createContext<ReturnType<typeof useSessions> | null>(null);

export function AgentChatSessions({ children }: { children: ReactNode }) {
  const sessions = useSessions();
  return <AgentSessions.Provider value={sessions}>{children}</AgentSessions.Provider>;
}

export function useAgentChatSessions() {
  const sessions = useContext(AgentSessions);
  if (!sessions) throw new Error('Agent chat sessions are unavailable.');
  return sessions;
}
