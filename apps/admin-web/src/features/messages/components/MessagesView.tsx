'use client';
import { useQuickReplies, type QuickReplyThread } from "@/features/quick-replies/hooks";
import { Button } from '@altitutor/ui';
import { Mail, MailOpen, UserRound } from 'lucide-react';
import { useRegisterRecordActions } from '@/features/command-palette/RecordActionsContext';
import { useAccessoryTitle } from '@/shared/hooks/useAccessoryTitle';
import { useRouter as useNextRouter } from 'next/navigation';

import { ConversationList } from '@/features/messages/components/ConversationList';
import { MessageThread } from '@/features/messages/components/MessageThread';
import { ConversationHeader } from '@/features/messages/components/ConversationHeader';
import { PersistedComposer } from '@/features/messages/components/Composer';
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Breadcrumb } from '@/shared/components/Breadcrumb';
import { ListSettingsMenu } from '@/shared/components/ListSettingsMenu';
import { NoteAlertPills } from '@/shared/components/NoteAlertPills';
import { usePanelMediaQuery } from '@/shared/hooks/usePanelMediaQuery';
import { ConversationPanes } from '@/shared/components/ConversationPanes';
import { usePaneNavigation } from '@/shared/hooks/usePaneNavigation';
import { useAccessoryTab } from '@/shared/contexts/AccessoryTabContext';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { useQuery } from '@tanstack/react-query';
import { useActiveAdminStaff, useAvailableSenders, useConversationList } from '@/features/messages/api/queries';
import {
  useAssignConversations,
  useMarkConversationRead,
  useMarkRead,
  useMarkUnread,
  useMarkContactUnread,
} from '@/features/messages/api/mutations';
import { formatContactName } from '@/features/messages/utils/formatContactName';
import { useUnknownNumberLinking } from '@/features/messages/hooks/useUnknownNumberLinking';
import { EntityCommunicationPanel } from '@/features/activity/components/EntityCommunicationPanel';
import {
  linkedConversationEntity,
} from '@/features/activity/lib/entityCommunication';
import {
  isContactConversation,
  isGroupConversation,
  type ConversationListItem,
  type ConversationSelection,
} from '@/features/messages/types';
import { GroupConversationActions } from '@/features/messages/imessage/GroupConversationActions';
import {
  usePendingAgentDraftAttempt,
  currentMessageDraftKey,
  getMessagingDraftKey,
  useMessagingListFilters,
  useMessagingUiStore,
} from '@/features/messages/state/messagingUiStore';

import { matchesAgentDraftRecipient, takeAgentMessageDraft, type AgentMessageDraft } from '../agent-draft';
import { useAuthStore } from '@/shared/lib/supabase/auth';

async function checkDraftRoute(draft: AgentMessageDraft) {
  const client = getSupabaseClient();
  const [{ data: conversation }, { data }, { data: sender }] = await Promise.all([
    client.from('conversations').select('contact_id,is_group_chat,group_chat_id').eq('id', draft.conversationId)
      .eq('owned_number_id', draft.senderId).in('status', ['OPEN', 'SNOOZED']).maybeSingle(),
    draft.recipient ? client.from('contacts').select('id,student_id,parent_id,staff_id,phone_e164,email')
      .eq('id', draft.recipient.contactId).is('retired_at', null).eq('is_opted_out', false).maybeSingle() : { data: null },
    client.from('owned_numbers').select('provider,sender_type,phone_e164,alphanumeric_sender_id')
      .eq('id', draft.senderId).maybeSingle(),
  ]);
  const senderAddress = sender?.sender_type === 'ALPHANUMERIC' ? sender.alphanumeric_sender_id : sender?.phone_e164;
  if (!conversation || sender?.provider !== draft.senderRoute.provider || senderAddress !== draft.senderRoute.address) {
    return false;
  }
  if (!draft.recipient) return draft.contactId === null && conversation.is_group_chat &&
    conversation.group_chat_id === draft.groupChatId;
  if (conversation.is_group_chat || conversation.contact_id !== draft.recipient.contactId) return false;
  const address = draft.destinationAddress?.toLowerCase();
  return Boolean(data && address && matchesAgentDraftRecipient(draft.recipient, data) &&
    (data.phone_e164 === address || (sender.provider === 'IMESSAGE' && data.email?.trim().toLowerCase() === address)));
}

export function MessagesView() {
  const { searchParams, router } = usePaneNavigation();
  const tabScope = useAccessoryTab();
  const targetMessageId = searchParams.get("message");
  const conversationParam = searchParams.get('conversation'); // For backward compatibility
  const contactParam = searchParams.get('contact');
  const groupParam = searchParams.get('group');
  const agentDraftId = searchParams.get('agentDraft');
  const draftActor = useAuthStore((state) => state.loading ? null : state.user?.id ?? null);
  const [agentDraft, setAgentDraft] = useState<AgentMessageDraft | null>(null);
  const [draftConflict, setDraftConflict] = useState(false);
  const draftDecision = useRef(0);
  const [draftError, setDraftError] = useState('');
  const { data: senders } = useAvailableSenders();
  useEffect(() => {
    if (!agentDraftId || !draftActor) return;
    const draft = takeAgentMessageDraft(agentDraftId, draftActor);
    if (draft) setAgentDraft(draft);
  }, [agentDraftId, draftActor]);
  const [activeContactId, setActiveContactId] = useState<string | null>(contactParam);
  const [composeIntent, setComposeIntent] = useState<{ contactId: string; destinationAddress?: string; senderId?: string } | null>(null);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(groupParam);
  const [mobileView, setMobileView] = useState<'list' | 'thread'>(contactParam || groupParam || conversationParam ? 'thread' : 'list');
  const isDesktopSplitPane = usePanelMediaQuery('(min-width: 768px)');
  const [isSearching, setIsSearching] = useState(false);
  const [filterTarget, setFilterTarget] = useState<HTMLDivElement | null>(null);
  const [composeTarget, setComposeTarget] = useState<HTMLDivElement | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const { ownedNumberFilter: selectedOwnedNumberId } =
    useMessagingListFilters(tabScope ? `tab:${tabScope.tab.key}` : "page");
  const nextRouter = useNextRouter();
  const draftKey = getMessagingDraftKey(
    activeGroupId
      ? { kind: "group", conversationId: activeGroupId }
      : { kind: "contact", contactId: activeContactId },
  );

  const pendingDraftSend = usePendingAgentDraftAttempt(draftKey, draftActor);
  const { data: conversationsByContact } = useConversationList(
    selectedOwnedNumberId,
  );
  const markRead = useMarkRead();
  const markUnread = useMarkUnread();
  const markContactUnread = useMarkContactUnread();
  const markConversationRead = useMarkConversationRead();
  const assignConversation = useAssignConversations();
  const { data: adminStaff = [] } = useActiveAdminStaff();

  // Convert conversationId to contactId if provided (backward compatibility)
  useEffect(() => {
    if (conversationParam && !contactParam && !groupParam) {
      let current = true;
      const supabase = getSupabaseClient();
      supabase
        .from("conversations")
        .select("contact_id,is_group_chat")
        .eq("id", conversationParam)
        .maybeSingle<{ contact_id: string | null; is_group_chat: boolean }>()
        .then(({ data }) => {
          if (!current) return;
          if (data?.is_group_chat) {
            setActiveGroupId(conversationParam);
            setActiveContactId(null);
            return;
          }
          if (data?.contact_id) {
            setActiveContactId(data.contact_id);
            setActiveGroupId(null);
            if (targetMessageId) return;
            // Update URL to use contact instead of conversation
            const params = new URLSearchParams(searchParams.toString());
            params.delete("conversation");
            params.set("contact", data.contact_id);
            router.replace(`/messages?${params.toString()}`);
          }
        });
      return () => {
        current = false;
      };
    }
  }, [conversationParam, contactParam, groupParam, searchParams, router, targetMessageId]);

  // Fetch active contact details for header
  const { data: activeContact } = useQuery({
    queryKey: ["contact", activeContactId],
    queryFn: async () => {
      if (!activeContactId) return null;
      const supabase = getSupabaseClient();
      const { data, error } = await supabase
        .from("contacts")
        .select(
          `
          id,
          phone_e164, email,
          contact_type, retired_at, is_opted_out,
          students (id, first_name, last_name),
          parents (id, first_name, last_name, parents_students (students (id, first_name, last_name))),
          staff (id, first_name, last_name, role)
        `,
        )
        .eq("id", activeContactId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!activeContactId,
  });

  useEffect(() => {
    if (contactParam) {
      setActiveContactId(contactParam);
      setActiveGroupId(null);
    } else if (groupParam) {
      setActiveGroupId(groupParam);
      setActiveContactId(null);
    } else if (!conversationParam) {
      setActiveContactId(null);
      setActiveGroupId(null);
    }
    setMobileView(contactParam || groupParam || conversationParam ? "thread" : "list");
  }, [contactParam, groupParam, conversationParam]);

  const activeAggregated = conversationsByContact?.find(
    (c): c is Extract<ConversationListItem, { kind: "contact" }> =>
      isContactConversation(c) && c.contactId === activeContactId,
  );
  const listedGroup = conversationsByContact?.find(
    (c): c is Extract<ConversationListItem, { kind: "group" }> =>
      isGroupConversation(c) && c.conversationId === activeGroupId,
  );
  // A referenced group can be closed, older than the inbox window or hidden by
  // its sender filter. Its identity must not depend on membership in that list.
  const { data: groupDetails } = useQuery({
    queryKey: ["messages", "group-details", activeGroupId],
    enabled: !!activeGroupId && !listedGroup,
    queryFn: async ({ signal }) => {
      const { data, error } = await getSupabaseClient()
        .from("conversations")
        .select("id,group_chat_id,group_chat_name,owned_number_id")
        .eq("id", activeGroupId!)
        .eq("is_group_chat", true)
        .abortSignal(signal)
        .maybeSingle();
      if (error) throw error;
      return data?.group_chat_id ? {
        conversationId: data.id,
        groupChatId: data.group_chat_id,
        groupName: data.group_chat_name,
        ownedNumberId: data.owned_number_id,
      } : null;
    },
  });
  const activeGroup = listedGroup ?? groupDetails;
  const readyDraft = agentDraft?.actor === draftActor && (
    (agentDraft.contactId && agentDraft.contactId === activeContact?.id) ||
    (!agentDraft.contactId && agentDraft.conversationId === activeGroup?.conversationId)
  ) ? agentDraft : null;

  useEffect(() => {
    if (!readyDraft || !draftKey || !senders) return;
    const sender = senders.find(({ id }) => id === readyDraft.senderId);
    if (!sender || (!readyDraft.contactId && activeGroup?.ownedNumberId !== readyDraft.senderId)) {
      setDraftError('The recipient or sender changed. Ask Alti Agent to prepare the draft again.');
      setAgentDraft(null);
      return;
    }
    let currentRequest = true;
    void Promise.all([useMessagingUiStore.persist.rehydrate(), checkDraftRoute(readyDraft)]).then(([, routeMatches]) => {
      if (!currentRequest) return;
      if (!routeMatches) {
        setDraftError('The recipient or sender changed. Ask Alti Agent to prepare a fresh draft.');
        setAgentDraft(null);
        return;
      }
      const storage = useMessagingUiStore.getState();
      if (useAuthStore.getState().user?.id !== readyDraft.actor) return;
      const currentKey = currentMessageDraftKey(storage.drafts, draftKey, readyDraft.actor);
      if (storage.draftSendAttempts[currentKey]?.payload) {
        setDraftError('Resolve the pending send before opening another draft.');
        setAgentDraft(null);
        return;
      }
      const existing = storage.drafts[currentKey];
      const routing = storage.draftRouting[currentKey];
      const previousRecipient = routing?.recipient;
      const nextRecipient = readyDraft.recipient;
      const recipientChanged = previousRecipient && (!nextRecipient || !matchesAgentDraftRecipient(previousRecipient, {
        id: nextRecipient.contactId, student_id: nextRecipient.studentId, parent_id: nextRecipient.parentId, staff_id: nextRecipient.staffId,
      }));
      if (existing?.trim() && (existing !== readyDraft.body || recipientChanged ||
        routing?.senderId !== readyDraft.senderId || routing.destinationAddress !== readyDraft.destinationAddress ||
        routing.conversationId !== readyDraft.conversationId || (routing.groupChatId ?? null) !== readyDraft.groupChatId ||
        routing.senderRoute?.provider !== readyDraft.senderRoute.provider ||
        routing.senderRoute?.address !== readyDraft.senderRoute.address)) {
        setDraftConflict(true);
        return;
      }
      storage.importAgentDraft(draftKey, readyDraft.actor, readyDraft.body, {
        senderId: readyDraft.senderId, destinationAddress: readyDraft.destinationAddress,
        recipient: readyDraft.recipient ?? undefined, conversationId: readyDraft.conversationId, senderRoute: readyDraft.senderRoute,
        groupChatId: readyDraft.groupChatId ?? undefined,
      });
      setAgentDraft(null);
    });
    return () => {
      currentRequest = false;
      draftDecision.current += 1;
    };
  }, [readyDraft, draftKey, senders, activeContact, activeGroup?.ownedNumberId]);

  async function decideDraft(replace: boolean) {
    const decision = ++draftDecision.current;
    if (replace && readyDraft && draftKey) {
      const routeMatches = await checkDraftRoute(readyDraft);
      if (draftDecision.current !== decision || useAuthStore.getState().user?.id !== readyDraft.actor) return;
      const storage = useMessagingUiStore.getState();
      const currentKey = currentMessageDraftKey(storage.drafts, draftKey, readyDraft.actor);
      if (storage.draftSendAttempts[currentKey]?.payload) {
        setDraftError('Resolve the pending send before opening another draft.');
      } else if (routeMatches) {
        storage.importAgentDraft(draftKey, readyDraft.actor, readyDraft.body, {
          senderId: readyDraft.senderId, destinationAddress: readyDraft.destinationAddress,
          recipient: readyDraft.recipient ?? undefined, conversationId: readyDraft.conversationId, senderRoute: readyDraft.senderRoute,
          groupChatId: readyDraft.groupChatId ?? undefined,
        });
      } else {
        setDraftError('The recipient or sender changed. Ask Alti Agent to prepare a fresh draft.');
      }
    }
    setDraftConflict(false);
    setAgentDraft(null);
  }

  const linkedEntity = linkedConversationEntity(activeContact);
  const recoveringHistoricalDraft = Boolean(pendingDraftSend && activeContact &&
    (activeContact.retired_at || activeContact.is_opted_out ||
      ![activeContact.phone_e164, activeContact.email?.toLowerCase()].includes(pendingDraftSend.destinationAddress)));

  const latestForSuggestion = activeGroupId ? listedGroup?.latestMessage : activeAggregated?.latestMessage;
  const quickReplyThread: QuickReplyThread | null = latestForSuggestion && (activeGroupId || activeContactId)
    ? {
        target: {
          kind: activeGroupId ? "conversation" : "contact",
          id: (activeGroupId ?? activeContactId)!,
          senderId: selectedOwnedNumberId ?? undefined,
        },
        revision: latestForSuggestion.id,
        unread: ((activeGroupId ? listedGroup : activeAggregated)?.unreadCount ?? 0) > 0,
      }
    : null;
  const quickSuggestions = useQuickReplies(
    (linkedEntity && activeContactId && !targetMessageId) || tabScope?.active === false
      ? null : quickReplyThread,
  );
  const conversationTitle = activeGroup
    ? activeGroup.groupName || "Group chat"
    : activeContact
      ? formatContactName({ contacts: activeContact })
      : "Messages";
  const isActiveUnread = !!activeAggregated && activeAggregated.unreadCount > 0;
  const isActiveGroupUnread = !!listedGroup && listedGroup.unreadCount > 0;

  const handleToggleReadHeader = () => {
    if (activeGroupId) {
      if (!listedGroup) return;
      if (isActiveGroupUnread && listedGroup.latestMessage?.id) {
        markConversationRead.mutate({
          conversationId: listedGroup.conversationId,
          lastMessageId: listedGroup.latestMessage.id,
        });
      } else {
        markUnread.mutate(listedGroup.conversationId);
      }
      return;
    }
    if (!activeContactId || !activeAggregated) return;
    if (isActiveUnread) {
      const lastMessageId = activeAggregated.latestMessage?.id;
      if (lastMessageId) {
        markRead.mutate({ contactId: activeContactId, lastMessageId });
      }
    } else {
      markContactUnread.mutate(activeContactId);
    }
  };

  const activeSelection: ConversationSelection | null = activeGroupId
    ? { kind: "group", conversationId: activeGroupId }
    : activeContactId
      ? { kind: "contact", contactId: activeContactId }
      : null;

  const { data: referenceTarget } = useQuery({
    queryKey: ['messages', 'reference-action-target', targetMessageId],
    enabled: Boolean(targetMessageId),
    queryFn: async () => {
      const db = getSupabaseClient();
      const { data: message, error } = await db.from('messages').select('conversation_id').eq('id', targetMessageId!).maybeSingle();
      if (error) throw error;
      if (!message) return null;
      const latest = await db.from('messages').select('id').eq('conversation_id', message.conversation_id).is('hidden_from_thread_at', null).order('created_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
      if (latest.error) throw latest.error;
      return { conversationId: message.conversation_id, lastMessageId: latest.data?.id };
    },
  });
  const referenceConversationIds = referenceTarget ? [referenceTarget.conversationId] : [];
  useRegisterRecordActions('message', targetMessageId ?? undefined, conversationTitle, [
    { id: 'mark-read', title: 'Mark as read', icon: MailOpen, action: () => { if (referenceTarget?.lastMessageId) markConversationRead.mutate({ conversationId: referenceTarget.conversationId, lastMessageId: referenceTarget.lastMessageId }); } },
    { id: 'mark-unread', title: 'Mark as unread', icon: Mail, action: () => { if (referenceTarget) markUnread.mutate(referenceTarget.conversationId); } },
    { id: 'unassign', title: 'Unassign conversation', icon: UserRound, disabled: assignConversation.isPending, action: () => assignConversation.mutate({ conversationIds: referenceConversationIds, staffId: null }) },
    ...adminStaff.map(person => ({ id: `assign-${person.id}`, title: `Assign to ${person.first_name} ${person.last_name}`, icon: UserRound, disabled: assignConversation.isPending, action: () => assignConversation.mutate({ conversationIds: referenceConversationIds, staffId: person.id }) })),
  ], { active: Boolean(referenceTarget), runOnly: true });

  useAccessoryTitle(activeSelection ? conversationTitle : "Messages");
  const handleConversationSelect = (selection: ConversationSelection) => {
    setComposeIntent(selection.kind === "contact" ? selection : null);
    setMobileView("thread");
    const params = new URLSearchParams(searchParams.toString());
    for (const key of ["contact", "conversation", "group", "message", "focus"]) {
      params.delete(key);
    }
    if (selection.kind === "contact") {
      setActiveContactId(selection.contactId);
      setActiveGroupId(null);
      params.set("contact", selection.contactId);
    } else {
      setActiveGroupId(selection.conversationId);
      setActiveContactId(null);
      params.set("group", selection.conversationId);
    }
    router.push(`/messages?${params.toString()}`);
  };

  const handleBack = () => {
    setIsSearching(false);
    const params = new URLSearchParams(searchParams.toString());
    for (const key of ["contact", "conversation", "group", "message", "focus"]) {
      params.delete(key);
    }
    router.push(params.size ? `/messages?${params}` : "/messages");
  };

  const handleTitleClick = () => {
    if (!linkedEntity) return;
    const route =
      linkedEntity.type === "student"
        ? "students"
        : linkedEntity.type === "parent"
          ? "parents"
          : "staff";
    nextRouter.push(`/${route}/${linkedEntity.id}`);
  };

  const linking = useUnknownNumberLinking({
    contactId: activeContactId,
    contact: activeContact,
    onLinked: (contactId) =>
      handleConversationSelect({
        kind: "contact",
        contactId,
        destinationAddress:
          composeIntent?.contactId === activeContactId
            ? composeIntent.destinationAddress
            : undefined,
        senderId:
          composeIntent?.contactId === activeContactId
            ? composeIntent.senderId
            : undefined,
      }),
  });

  const showConversation = Boolean(activeSelection) &&
    (Boolean(tabScope) || isDesktopSplitPane || mobileView === "thread");
  // A linked message needs the final thread width before scrolling to its bubble.
  const animateConversationListResize = !targetMessageId;

  const conversationHeader = (
    <>
      <ConversationHeader
        showConversationActions={showConversation}
        filterControl={<div ref={setFilterTarget} className="empty:hidden" />}
        extraActions={<>
          {!showConversation && <ListSettingsMenu list="messages" inline />}
          <div ref={setComposeTarget} className="empty:hidden" />
        </>}
        compactActions
        paneHeader
        title={conversationTitle}
        titleSlot={
          <Breadcrumb
            primary
            className="m-0 min-w-0 gap-1.5"
            items={showConversation ? [
              { label: "Messages", onClick: handleBack },
              { label: conversationTitle, onClick: linkedEntity ? handleTitleClick : undefined, entity: linkedEntity ?? undefined },
            ] : [{ label: "Messages" }]}
          />
        }
        onSearchToggle={() => setIsSearching(!isSearching)}
        onTitleClick={linkedEntity ? handleTitleClick : undefined}
        isUnread={
          activeSelection && (!activeGroupId || listedGroup)
            ? activeGroup
              ? isActiveGroupUnread
              : isActiveUnread
            : undefined
        }
        onToggleRead={activeSelection && (!activeGroupId || listedGroup) ? handleToggleReadHeader : undefined}
        messageId={(listedGroup ?? activeAggregated)?.latestMessage?.id ?? null}
        assigneeId={(listedGroup ?? activeAggregated)?.assignedStaffId ?? null}
        staffOptions={adminStaff}
        onAssign={(staffId) => {
          const conversationIds = (listedGroup ?? activeAggregated)?.conversationIds ?? [];
          if (conversationIds.length) assignConversation.mutate({ conversationIds, staffId });
        }}
        contact={activeContact}
        showUnknownNumberActions={linking.showUnknownNumberActions}
        isLinkingPhone={linking.isLinkingPhone}
        studentOptionsWithoutPhone={linking.studentOptionsWithoutPhone}
        parentOptionsWithoutPhone={linking.parentOptionsWithoutPhone}
        staffOptionsWithoutPhone={linking.staffOptionsWithoutPhone}
        onCreateStudent={linking.onCreateStudent}
        onCreateParent={linking.onCreateParent}
        onCreateStaff={linking.onCreateStaff}
        onAssignStudent={linking.onAssignStudent}
        onAssignParent={linking.onAssignParent}
        onAssignStaff={linking.onAssignStaff}
        extraMenuItems={
          activeGroup ? (
            <GroupConversationActions
              variant="menu"
              conversationId={activeGroup.conversationId}
              currentName={activeGroup.groupName}
            />
          ) : undefined
        }
      />
      {tabScope && linkedEntity ? (
        <NoteAlertPills
          entityType={linkedEntity.type}
          entityId={linkedEntity.id}
          className="shrink-0 border-b px-4 py-2"
        />
      ) : null}
    </>
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {conversationHeader}
      {draftError && <p role="alert" className="border-b p-3 text-sm">{draftError}</p>}
      {draftConflict && readyDraft && (
        <div role="group" aria-label="Choose which message draft to keep" className="space-y-2 border-b p-3 text-sm">
          <p>This conversation already has a draft.</p>
          <p className="max-h-24 overflow-y-auto whitespace-pre-wrap text-muted-foreground">{readyDraft.body}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void decideDraft(false)}>Keep existing draft</Button>
            <Button size="sm" onClick={() => void decideDraft(true)}>Replace draft</Button>
          </div>
        </div>
      )}
      <ConversationPanes
        label="Messages conversation"
        threadOnly={Boolean(tabScope)}
        animateListResize={animateConversationListResize}
        list={
          <ConversationList
            filterScope={tabScope ? `tab:${tabScope.tab.key}` : "page"}
            composeTarget={composeTarget}
            activeSelection={activeSelection}
            onSelect={handleConversationSelect}
          />
        }
        thread={showConversation && (
          <div className="flex-1 flex flex-col min-h-0">
            {linkedEntity && activeContactId && !targetMessageId && !recoveringHistoricalDraft ? (
              <EntityCommunicationPanel
                initialConversationId={agentDraftId ? conversationParam ?? undefined : undefined}
                key={`${linkedEntity.type}:${linkedEntity.id}:${activeContactId}`}
                entityType={linkedEntity.type}
                entityId={linkedEntity.id}
                initialContactId={activeContactId}
                initialDestinationAddress={
                  composeIntent?.contactId === activeContactId
                    ? composeIntent.destinationAddress
                    : undefined
                }
                initialSenderId={
                  composeIntent?.contactId === activeContactId
                    ? composeIntent.senderId
                    : undefined
                }
                hideHistoryToolbar
                quickReplies={tabScope?.active !== false}
                quickReplyUnread={isActiveUnread}
                renderHeader={(filter) => showConversation && filterTarget
                  ? createPortal(filter, filterTarget)
                  : null
                }
                isSearching={isSearching}
                searchTerm={searchTerm}
                onSearchTermChange={setSearchTerm}
                onExitSearch={() => setIsSearching(false)}
              />
            ) : activeContactId || activeGroup ? (
              <>
                <MessageThread
                  quickReplyFollowThrough={quickSuggestions.followThrough}
                  activityMessageType={tabScope ? (activeGroup ? "group" : linkedEntity?.type ?? "other") : undefined}
                  referenceFocus={searchParams.get("focus")}
                  targetMessageId={targetMessageId}
                  contactId={activeContactId}
                  conversationId={
                    targetMessageId || agentDraftId
                      ? conversationParam ?? activeGroup?.conversationId
                      : activeGroup?.conversationId
                  }
                  ownedNumberId={selectedOwnedNumberId}
                  isSearching={isSearching}
                  searchTerm={searchTerm}
                  onSearchTermChange={setSearchTerm}
                  onExitSearch={() => setIsSearching(false)}
                />
                <PersistedComposer
                  contactId={activeContactId}
                  initialDestinationAddress={
                    composeIntent?.contactId === activeContactId
                      ? composeIntent.destinationAddress
                      : undefined
                  }
                  conversationId={activeGroup?.conversationId}
                  groupChatId={activeGroup?.groupChatId}
                  initialSenderId={
                    activeGroup?.ownedNumberId ??
                    (composeIntent?.contactId === activeContactId
                      ? composeIntent.senderId
                      : undefined)
                  }
                  onTyping={isSearching ? () => setIsSearching(false) : undefined}
                  quickReplyThread={quickReplyThread}
                  quickSuggestions={quickSuggestions}
                  draftKey={draftKey}
                />
              </>
            ) : null}
          </div>
        )}
      />

      {linking.linkingModals}
    </div>
  );
}
