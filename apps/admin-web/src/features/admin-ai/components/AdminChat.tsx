'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { Bot, PanelLeft, Settings2, SquarePen } from 'lucide-react';
import { Button, type JSONContent } from '@altitutor/ui';
import { AdminActionGroup } from '@/shared/components/AdminActionGroup';
import { adminPageHeaderClass } from '@/shared/components/adminPageHeaderStyle';
import { AgentComposer } from './AgentComposer';
import { AgentMessage } from './AgentMessage';
import { type AgentChatMessage, composerDocument, readComposer } from '../chat-content';

const transport = new DefaultChatTransport<AgentChatMessage>({
  api: '/api/admin-ai/chat',
  prepareSendMessagesRequest({ id, messages }) {
    return { body: { threadId: id, message: messages.at(-1) } };
  },
});

function textDocument(text: string): JSONContent {
  return {
    type: 'doc',
    content: text.split('\n').map((line) => ({
      type: 'paragraph',
      content: line ? [{ type: 'text', text: line }] : [],
    })),
  };
}

export function AdminChat({
  id,
  initialMessages,
  threads,
}: {
  id: string;
  initialMessages: AgentChatMessage[];
  threads: { id: string; title: string }[];
}) {
  const [draft, setDraft] = useState<JSONContent | null>(null);
  const [notice, setNotice] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const { messages, sendMessage, setMessages, status, stop, error } = useChat<AgentChatMessage>({
    id,
    messages: initialMessages,
    transport,
    onFinish: ({ message, messages: conversation, isAbort, isError, isDisconnect }) => {
      const hasAnswer = message.parts.some((part) => part.type === 'text' && part.text.trim());
      const lastUser = conversation.findLastIndex(({ role }) => role === 'user');
      const original = conversation[lastUser];
      const firstText = original?.parts.find((part) => part.type === 'text');
      if (isAbort || isError || isDisconnect || !hasAnswer) {
        if (original) {
          setDraft((original.metadata?.document as JSONContent | undefined) ?? textDocument(firstText?.text ?? ''));
          setMessages(conversation.slice(0, lastUser));
        }
        if (!isAbort && !isError && !isDisconnect) {
          setNotice('The agent finished without an answer. Try a narrower question.');
        }
        return;
      }
      window.history.replaceState(null, '', `/ai-chat?thread=${id}`);
      const firstUser = conversation.find(({ role }) => role === 'user');
      const title = firstUser?.parts.find((part) => part.type === 'text')?.text.trim() ?? '';
      setNewTitle(title.slice(0, 100));
    },
  });
  const busy = status === 'submitted' || status === 'streaming';
  const chats = newTitle && !threads.some((thread) => thread.id === id)
    ? [{ id, title: newTitle }, ...threads]
    : threads;

  useEffect(() => {
    const panel = scroller.current;
    if (panel && follow.current) panel.scrollTop = panel.scrollHeight;
  }, [messages, busy]);

  function submit(document: JSONContent) {
    const parsed = composerDocument.safeParse(document);
    if (!parsed.success || busy) return;
    const { text, mentions } = readComposer(parsed.data);
    if (!text || text.length > 4000) return;
    follow.current = true;
    setDraft(null);
    setNotice('');
    void sendMessage({ text, metadata: { document: parsed.data, entities: mentions } });
  }

  return (
    <section aria-label="Agent" className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <header className={adminPageHeaderClass} data-admin-page-header>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Button type="button" variant="ghost" size="icon" className="size-8 md:hidden" aria-label="Chats" aria-expanded={showHistory} aria-controls="agent-chats" onClick={() => setShowHistory(!showHistory)}>
            <PanelLeft className="size-4" />
          </Button>
          <h1 data-pane-title="Agent" className="truncate text-sm font-medium">Agent</h1>
        </div>
        <AdminActionGroup label="Agent actions">
          <Button asChild variant="ghost" size="icon" className="size-8" aria-label="Agent settings" title="Agent settings">
            <Link href="/settings/ai"><Settings2 className="size-4" /></Link>
          </Button>
          <Button asChild variant="outline" size="sm" title="New chat">
            <Link href="/ai-chat"><SquarePen className="size-4" /> New chat</Link>
          </Button>
        </AdminActionGroup>
      </header>
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <aside id="agent-chats" aria-label="Chats" className={`${showHistory ? 'absolute inset-y-0 left-0 z-10 flex shadow-lg' : 'hidden'} w-56 shrink-0 flex-col border-r bg-muted/25 md:static md:flex md:shadow-none ${showHistory ? 'bg-background' : ''}`}>
          <h2 className="px-4 pb-2 pt-4 text-xs font-medium text-muted-foreground">Chats</h2>
          <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-label="Chat history">
            {chats.length === 0 && <p className="px-2 py-2 text-sm text-muted-foreground">No chats yet</p>}
            {chats.map((thread) => (
              <Link key={thread.id} aria-current={thread.id === id ? 'page' : undefined} href={`/ai-chat?thread=${thread.id}`}
                onClick={() => setShowHistory(false)} title={thread.title}
                className="block truncate rounded-md px-2.5 py-2 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-accent aria-[current=page]:font-medium">
                {thread.title}
              </Link>
            ))}
          </nav>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" onScroll={(event) => {
            const panel = event.currentTarget;
            follow.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 96;
          }}>
            <div aria-label="Conversation" className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-8">
              {messages.length === 0 && (
                <div className="m-auto flex max-w-sm flex-col items-center gap-3 px-3 text-center">
                  <span className="rounded-2xl border bg-muted/50 p-3"><Bot className="size-6" aria-hidden /></span>
                  <h2 className="text-xl font-semibold tracking-tight">What can I help you with?</h2>
                  <p className="text-sm text-muted-foreground">Ask about Altitutor records, or reference a record directly in your message.</p>
                </div>
              )}
              {messages.map((message, index) => (
                <AgentMessage key={message.id} message={message} streaming={busy && index === messages.length - 1} />
              ))}
              {status === 'submitted' && <p role="status" className="text-sm text-muted-foreground">Working on your request…</p>}
            </div>
          </div>
          <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-4 pt-2 sm:px-8">
            {notice && <p role="status" className="mb-2 text-sm text-muted-foreground">{notice}</p>}
            {error && <p role="alert" className="mb-2 text-sm text-destructive">{error.message}</p>}
            <AgentComposer document={draft} onChange={setDraft} onSubmit={submit} busy={busy} onStop={() => void stop()} />
          </div>
        </div>
      </div>
    </section>
  );
}
