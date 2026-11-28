'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ListSettingsMenu } from '@/shared/components/ListSettingsMenu';
import { changeAgentChat } from '../server/actions';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { Archive, ArchiveRestore, Bot, PanelLeft, SquarePen } from 'lucide-react';
import { Button, DropdownMenuItem, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, type JSONContent } from '@altitutor/ui';
import { AdminActionGroup } from '@/shared/components/AdminActionGroup';
import { adminPageHeaderClass } from '@/shared/components/adminPageHeaderStyle';
import { AgentComposer } from './AgentComposer';
import { AgentMessage } from './AgentMessage';
import { type AgentChatMessage, composerDocument, readComposer } from '../chat-content';

const transport = new DefaultChatTransport<AgentChatMessage>({
  api: '/api/admin-ai/chat',
  prepareSendMessagesRequest({ id, messages, body }) {
    return { body: { ...body, threadId: id, message: messages.at(-1) } };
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
  models = [],
  selectedModel = null,
  defaultModel,
  archived = false,
}: {
  id: string;
  initialMessages: AgentChatMessage[];
  threads: { id: string; title: string; first_message?: string | null }[];
  models?: { id: string; name: string }[];
  selectedModel?: string | null;
  defaultModel?: string;
  archived?: boolean;
}) {
  const [draft, setDraft] = useState<JSONContent | null>(null);
  const [notice, setNotice] = useState('');
  const router = useRouter();
  const [newChat, setNewChat] = useState<{ id: string; title: string; first_message: string }>();
  const [model, setModel] = useState(selectedModel ?? '');
  const [changing, startTransition] = useTransition();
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
      setNewChat({ id, title: Array.from(title).slice(0, 100).join(''), first_message: title });
    },
  });
  const busy = status === 'submitted' || status === 'streaming';
  const chats = newChat && !threads.some((thread) => thread.id === id)
    ? [newChat, ...threads]
    : threads;

  function updateArchive() {
    startTransition(async () => {
      const failure = await changeAgentChat(id, archived ? 'restore' : 'archive');
      if (failure) {
        setNotice(failure);
        return;
      }
      if (archived) router.refresh();
      else router.push('/ai-chat');
    });
  }

  useEffect(() => {
    const panel = scroller.current;
    if (panel && follow.current) panel.scrollTop = panel.scrollHeight;
  }, [messages, busy]);

  function submit(document: JSONContent) {
    const parsed = composerDocument.safeParse(document);
    if (!parsed.success || busy || changing || archived) return;
    const { text, mentions } = readComposer(parsed.data);
    if (!text || text.length > 4000) return;
    follow.current = true;
    setDraft(null);
    setNotice('');
    void sendMessage({ text, metadata: { document: parsed.data, entities: mentions } }, { body: { modelProfileId: model || null } });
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
          <select aria-label="Chat model" value={model} disabled={busy || changing || archived}
            onChange={(event) => setModel(event.target.value)}
            className="h-8 min-w-0 max-w-36 truncate rounded-md border bg-background px-2 text-sm sm:max-w-52">
            <option value="">{defaultModel ? `Default · ${defaultModel}` : 'Default model'}</option>
            {model && !models.some(({ id }) => id === model) && <option value={model} disabled>Model unavailable</option>}
            {models.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
          </select>
          <Button asChild size="sm" title="New chat">
            <Link href="/ai-chat"><SquarePen className="size-4" /> New chat</Link>
          </Button>
          <ListSettingsMenu list="agent" inline>
            {(initialMessages.length > 0 || newChat) && (
              <DropdownMenuItem onSelect={updateArchive} disabled={busy || changing}>
                {archived ? <ArchiveRestore /> : <Archive />}
                {archived ? 'Restore chat' : 'Archive chat'}
              </DropdownMenuItem>
            )}
          </ListSettingsMenu>
        </AdminActionGroup>
      </header>
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <aside id="agent-chats" aria-label="Chats" className={`${showHistory ? 'absolute inset-y-0 left-0 z-10 flex shadow-lg' : 'hidden'} w-56 shrink-0 flex-col border-r bg-muted/25 md:static md:flex md:shadow-none ${showHistory ? 'bg-background' : ''}`}>
          <h2 className="px-4 pb-2 pt-4 text-xs font-medium text-muted-foreground">Chats</h2>
          <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-label="Chat history">
            {chats.length === 0 && <p className="px-2 py-2 text-sm text-muted-foreground">No chats yet</p>}
            <TooltipProvider delayDuration={350}>
              {chats.map((thread) => (
                <Tooltip key={thread.id}>
                  <TooltipTrigger asChild>
                    <Link aria-current={thread.id === id ? 'page' : undefined} href={`/ai-chat?thread=${thread.id}`}
                      onClick={() => setShowHistory(false)}
                      className="block truncate rounded-md px-2.5 py-2 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-muted aria-[current=page]:font-medium">
                      {thread.title}
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="max-w-[min(22rem,70vw)]">
                    <span className="line-clamp-8 whitespace-pre-wrap break-words">{thread.first_message || thread.title}</span>
                  </TooltipContent>
                </Tooltip>
              ))}
            </TooltipProvider>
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
            {archived ? (
              <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                <p>This chat is archived.</p>
                <Button size="sm" variant="outline" onClick={updateArchive} disabled={changing}>Restore chat</Button>
              </div>
            ) : <AgentComposer document={draft} onChange={setDraft} onSubmit={submit} busy={busy} onStop={() => void stop()} />}
          </div>
        </div>
      </div>
    </section>
  );
}
