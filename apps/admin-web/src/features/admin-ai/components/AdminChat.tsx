'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ListSettingsMenu } from '@/shared/components/ListSettingsMenu';
import type { AgentModelOption, AgentReasoningEffort } from '../reasoning';
import { changeAgentChat, setAgentChatPinned } from '../server/actions';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, useTransition } from 'react';
import { useChat } from '@ai-sdk/react';
import { Archive, ArchiveRestore, PanelLeft, Pin, PinOff, SquarePen, X } from 'lucide-react';
import { Button, DropdownMenuItem, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger, type JSONContent } from '@altitutor/ui';
import { AdminPageActions } from '@/shared/components/AdminPageActions';
import { AdminPageActionButton } from '@/shared/components/admin-page-action-button';
import { getOtherWorkspacePanes } from '@/shared/components/pane-workspace/pane-routing';
import { usePanelMediaQuery } from '@/shared/hooks/usePanelMediaQuery';
import { AltiAgentIcon } from '@/shared/components/AltiAgentIcon';
import { agentChatHref, useAgentChatSessions } from './AgentChatSessions';
import { AgentComposer } from './AgentComposer';
import { AgentProgress, agentProgress } from './AgentProgress';
import { AgentMessage } from './AgentMessage';
import { WriteApprovalCard } from './WriteApprovalCard';
import type { WriteProposal } from '../server/write-proposals';
import { type AgentChatMessage, composerDocument, readComposer } from '../chat-content';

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
  defaultReasoning = null,
  archived = false,
  proposals = [],
  hasThread = initialMessages.length > 0,
}: {
  id: string;
  initialMessages: AgentChatMessage[];
  threads: { id: string; title: string; first_message?: string | null; pinned_at?: string | null }[];
  models?: AgentModelOption[];
  selectedModel?: string | null;
  defaultModel?: AgentModelOption;
  defaultReasoning?: AgentReasoningEffort | null;
  archived?: boolean;
  proposals?: WriteProposal[];
  hasThread?: boolean;
}) {
  const [draft, setDraft] = useState<JSONContent | null>(null);
  const [notice, setNotice] = useState('');
  const router = useRouter();
  const { entries, createChat, attach, detach, submit: submitPrompt, discardQueuedPrompt, sendNextQueuedPrompt, showPane, canAffectView, remove } = useAgentChatSessions();
  const session = entries.get(id);
  const [chat] = useState(() => createChat(id, initialMessages));
  useLayoutEffect(() => attach(id), [attach, id]);
  const modelDefault = defaultReasoning && defaultModel?.reasoningOptions.includes(defaultReasoning) ? defaultReasoning : null;
  const [reasoning, setReasoning] = useState<AgentReasoningEffort | null>(session ? session.reasoning : modelDefault);
  const [model, setModel] = useState(session?.model ?? selectedModel ?? defaultModel?.id ?? '');
  const [changing, startTransition] = useTransition();
  const wide = usePanelMediaQuery('(min-width: 768px)');
  const [historyWidth, setHistoryWidth] = useState(224);
  useEffect(() => {
    const saved = Number(window.localStorage.getItem('admin-agent-chat-sidebar-width'));
    if (saved >= 176 && saved <= 360) setHistoryWidth(saved);
  }, []);
  function saveHistoryWidth(width: number) {
    setHistoryWidth(width);
    window.localStorage.setItem('admin-agent-chat-sidebar-width', String(width));
  }
  const resizeStart = useRef<{ x: number; width: number } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const openHistory = wide || showHistory;
  const historyToggle = useRef<HTMLButtonElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const { messages, status, stop, error } = useChat({ chat });
  const retry = session?.retry;
  useEffect(() => {
    if (retry) setDraft((draft) => draft ?? retry.document ?? textDocument(retry.text));
  }, [retry]);

  const refreshApproval = useRef<string | undefined>(undefined);
  const approval = session?.approval;
  useEffect(() => {
    if (approval && canAffectView(id) && refreshApproval.current !== approval && !proposals.some(({ messageId }) => messageId === approval)) {
      refreshApproval.current = approval;
      router.refresh();
    }
  }, [approval, canAffectView, id, proposals, router]);
  const busy = status === 'submitted' || status === 'streaming';
  const modelName = models.find(({ id }) => id === model)?.name ?? 'the model';
  const progress = busy ? agentProgress(messages.at(-1), status === 'submitted') : null;

  const awaitingApproval = proposals.some(({ state }) => state === 'pending') ||
    Boolean(approval && !proposals.some(({ messageId }) => messageId === approval));
  const saved = hasThread || Boolean(session?.saved);
  const started = saved || Boolean(session?.running);
  const savedIds = new Set(threads.map(({ id }) => id));
  const liveChats = [...entries.values()].reverse().filter((entry) => !savedIds.has(entry.id));
  const chats = [...threads.filter(({ pinned_at }) => pinned_at), ...liveChats, ...threads.filter(({ pinned_at }) => !pinned_at)];

  function updateThread(threadId: string, action: 'pin' | 'unpin' | 'archive') {
    startTransition(async () => {
      const failure = action === 'archive' ? await changeAgentChat(threadId, 'archive')
        : await setAgentChatPinned(threadId, action === 'pin');
      if (failure) return setNotice(failure);
      if (action === 'archive') remove(threadId);
      if (action === 'archive' && threadId === id) {
        detach(id);
        router.push('/agent');
      } else router.refresh();
    });
  }

  function updateArchive() {
    startTransition(async () => {
      const failure = await changeAgentChat(id, archived ? 'restore' : 'archive');
      if (failure) {
        setNotice(failure);
        return;
      }
      if (archived) router.refresh();
      else {
        remove(id);
        detach(id);
        router.push('/agent');
      }
    });
  }

  useEffect(() => {
    const panel = scroller.current;
    if (panel && follow.current) panel.scrollTop = panel.scrollHeight;
  }, [messages, busy, progress?.key]);

  function submit(document: JSONContent) {
    const parsed = composerDocument.safeParse(document);
    if (!parsed.success || changing || archived || awaitingApproval) return;
    const { text, mentions } = readComposer(parsed.data);
    if (!text || text.length > 4000) return;
    if (!submitPrompt(chat, {
      text, metadata: { document: parsed.data, entities: mentions }, panes: getOtherWorkspacePanes(),
    }, { model, reasoning, saved })) {
      setNotice('The message queue is full.');
      return;
    }
    follow.current = true;
    setDraft(null);
    setNotice('');
  }

  return (
    <section aria-label="Agent" className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !wide && showHistory && !event.defaultPrevented) {
          setShowHistory(false);
          historyToggle.current?.focus();
        }
      }}>
      <ListSettingsMenu list="agent">
        {saved && (
          <DropdownMenuItem onSelect={updateArchive} disabled={busy || changing} className="gap-2">
            {archived ? <ArchiveRestore className="size-4 shrink-0" /> : <Archive className="size-4 shrink-0" />}
            {archived ? 'Restore chat' : 'Archive chat'}
          </DropdownMenuItem>
        )}
      </ListSettingsMenu>
      <AdminPageActions>
        <AdminPageActionButton icon={<SquarePen className="size-4" />} label="New chat" onClick={() => {
          if (!started && !busy) setDraft(null);
          detach(id);
          router.push('/agent');
        }} />
      </AdminPageActions>
      {!wide && (
        <AdminPageActions priority="leading">
          <Button ref={historyToggle} type="button" variant="ghost" size="icon" aria-expanded={showHistory}
            aria-controls="agent-chats" aria-label={showHistory ? 'Hide chats' : 'Show chats'}
            onClick={() => setShowHistory((visible) => !visible)}>
            <PanelLeft className="size-4" />
          </Button>
        </AdminPageActions>
      )}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {!wide && (
          <button type="button" aria-label="Close chat history" tabIndex={-1} inert={!showHistory}
            onClick={() => { setShowHistory(false); historyToggle.current?.focus(); }}
            className={`absolute inset-0 z-10 bg-black/20 motion-safe:transition-opacity motion-safe:duration-200 ${showHistory ? 'opacity-100' : 'pointer-events-none opacity-0'}`} />
        )}
        <aside id="agent-chats" aria-label="Chats" inert={!openHistory} style={wide ? { width: historyWidth } : undefined}
          className={`z-20 flex w-56 shrink-0 flex-col border-r bg-background ${wide
            ? 'relative'
            : `absolute inset-y-0 left-0 shadow-lg motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-[cubic-bezier(0.23,1,0.32,1)] ${showHistory ? 'translate-x-0' : '-translate-x-full'}`}`}>
          <h2 className="px-4 pb-2 pt-4 text-xs font-medium text-muted-foreground">Chats</h2>
          <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-label="Chat history">
            {chats.length === 0 && <p className="px-2 py-2 text-sm text-muted-foreground">No chats yet</p>}
            <TooltipProvider delayDuration={350}>
              {chats.map((thread) => {
                const entry = entries.get(thread.id);
                const threadSaved = savedIds.has(thread.id) || Boolean(entry?.saved);
                const href = agentChatHref(thread.id, threadSaved);
                return <div key={thread.id} className="group relative rounded-md hover:bg-muted focus-within:bg-muted">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Link aria-current={thread.id === id ? 'page' : undefined} href={href} prefetch={false}
                      onClick={(event) => {
                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                        if (thread.id !== id) detach(id);
                        setShowHistory(false);
                      }}
                      className="flex min-w-0 items-center gap-1.5 rounded-md px-2.5 py-2 text-sm outline-none group-hover:pr-16 group-focus-within:pr-16 [@media(hover:none)]:pr-16 focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-muted aria-[current=page]:font-medium">
                      {'pinned_at' in thread && thread.pinned_at && <Pin className="size-3 shrink-0 text-muted-foreground" aria-label="Pinned" />}
                      <span className="truncate">{thread.title}</span>
                      {entry?.running && <span aria-label="Generating reply" role="img"
                        className="size-1.5 shrink-0 rounded-full bg-foreground/65 motion-safe:animate-pulse" />}
                    </Link>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="max-w-[min(22rem,70vw)]">
                    <span className="line-clamp-8 whitespace-pre-wrap break-words">{thread.first_message || thread.title}</span>
                  </TooltipContent>
                </Tooltip>
                <div className="absolute inset-y-0 right-1 flex items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                  <Button size="icon" variant="ghost" type="button" className="size-7" disabled={changing || !threadSaved || entry?.running}
                    aria-label={`${'pinned_at' in thread && thread.pinned_at ? 'Unpin' : 'Pin'} ${thread.title}`}
                    onClick={() => updateThread(thread.id, 'pinned_at' in thread && thread.pinned_at ? 'unpin' : 'pin')}>
                    {'pinned_at' in thread && thread.pinned_at ? <PinOff className="size-4" /> : <Pin className="size-4" />}
                  </Button>
                  <Button size="icon" variant="ghost" type="button" className="size-7" disabled={changing || !threadSaved || entry?.running}
                    aria-label={`Archive ${thread.title}`} onClick={() => updateThread(thread.id, 'archive')}>
                    <Archive className="size-4" />
                  </Button>
                </div>
                </div>;
              })}
            </TooltipProvider>
          </nav>
        </aside>
        {wide && <div role="separator" tabIndex={0} aria-label="Resize chats sidebar" aria-orientation="vertical"
          aria-valuemin={176} aria-valuemax={360} aria-valuenow={historyWidth}
          className="z-20 -ml-1 w-2 shrink-0 cursor-col-resize touch-none hover:bg-border focus-visible:bg-border"
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            resizeStart.current = { x: event.clientX, width: historyWidth };
          }}
          onPointerMove={(event) => {
            const start = resizeStart.current;
            if (start) setHistoryWidth(Math.min(360, Math.max(176, start.width + event.clientX - start.x)));
          }}
          onPointerUp={(event) => {
            const start = resizeStart.current;
            if (start) saveHistoryWidth(Math.min(360, Math.max(176, start.width + event.clientX - start.x)));
          }}
          onLostPointerCapture={() => { resizeStart.current = null; }}
          onKeyDown={(event) => {
            const delta = event.key === 'ArrowLeft' ? -16 : event.key === 'ArrowRight' ? 16 : 0;
            if (!delta) return;
            event.preventDefault();
            saveHistoryWidth(Math.min(360, Math.max(176, historyWidth + delta)));
          }} />}
        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" onScroll={(event) => {
            const panel = event.currentTarget;
            follow.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 96;
          }}>
            <div aria-label="Conversation" className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-8">
              {messages.length === 0 && !retry && (
                <div className="m-auto flex max-w-sm flex-col items-center gap-3 px-3 text-center">
                  <span className="rounded-2xl border bg-muted/50 p-3"><AltiAgentIcon className="size-7" /></span>
                  <h2 className="text-xl font-semibold tracking-tight">What can I help you with?</h2>
                  <p className="text-sm text-muted-foreground">Ask about Altitutor records, or reference a record directly in your message.</p>
                </div>
              )}
              {messages.map((message, index) => (
                <Fragment key={message.id}>
                  <AgentMessage message={message} streaming={busy && index === messages.length - 1} />
                  {proposals.filter(({ messageId }) => messageId === message.id).map((proposal) => (
                    <WriteApprovalCard key={proposal.id} proposal={proposal} threadId={id} archived={archived} />
                  ))}
                </Fragment>
              ))}
              {retry?.activity && <AgentMessage message={retry.activity} streaming={false} />}
              {progress && <AgentProgress key={progress.key} phase={progress.phase} modelName={modelName} />}
            </div>
          </div>
          <div className="mx-auto w-full max-w-3xl shrink-0 px-4 pb-4 pt-2 sm:px-8">
            {(notice || retry?.notice) && <p role="status" className="mb-2 text-sm text-muted-foreground">{notice || retry?.notice}</p>}
            {session?.pane && <Button type="button" size="sm" variant="outline" className="mb-2"
              onClick={() => showPane(id)}>Open {session.pane.title} alongside</Button>}
            {error && <p role="alert" className="mb-2 text-sm text-destructive">{error.message}</p>}
            {Boolean(session?.queue.length) && (
              <ul aria-label="Queued messages" className="mb-2 max-h-36 space-y-1 overflow-y-auto">
                {session?.queue.map((prompt) => (
                  <li key={prompt.id} className="flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-sm">
                    <span className="min-w-0 flex-1 truncate">{prompt.text}</span>
                    <Button type="button" size="icon" variant="ghost" className="size-7 shrink-0"
                      aria-label={`Remove queued message: ${prompt.text}`} onClick={() => discardQueuedPrompt(id, prompt.id)}>
                      <X className="size-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {Boolean(session?.queue.length) && !archived && !awaitingApproval && !busy && !session?.running && (
              <Button type="button" size="sm" variant="outline" className="mb-2" disabled={changing}
                onClick={() => { follow.current = true; sendNextQueuedPrompt(id, true); }}>
                Send next queued message
              </Button>
            )}
            {archived ? (
              <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                <p>This chat is archived.</p>
                <Button size="sm" variant="outline" onClick={updateArchive} disabled={changing}>Restore chat</Button>
              </div>
            ) : awaitingApproval ? <p className="text-sm text-muted-foreground">Approve or decline the proposed action to continue.</p>
              : <AgentComposer document={draft} onChange={setDraft} onSubmit={submit} busy={busy || Boolean(session?.running)} onStop={() => void stop()} hasQueuedMessages={Boolean(session?.queue.length)}
              modelPicker={!started && !busy ? { models, value: model, reasoning, onReasoningChange: setReasoning, onChange: (id) => {
                setModel(id);
                setReasoning(id === defaultModel?.id ? modelDefault : null);
              } } : undefined} />}
          </div>
        </div>
      </div>
    </section>
  );
}
