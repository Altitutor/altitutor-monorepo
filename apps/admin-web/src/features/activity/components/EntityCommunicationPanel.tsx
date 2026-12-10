"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button, savedViewShowsBadge } from "@altitutor/ui";
import { useQuickFilters } from "@/features/quick-filters/hooks/useQuickFilters";
import { useQueryClient } from "@tanstack/react-query";
import { useQuickReplies, type QuickReplyThread } from "@/features/quick-replies/hooks";
import { ComposerRecipientSelector } from "@/features/messages/components/ComposerRecipientSelector";
import { cn } from "@/shared/utils";
import { useActivityHistorySearch } from "../hooks/useActivityHistorySearch";
import { useChildrenActivity } from "../hooks/useChildrenActivity";
import { CommunicationSourceFilter } from "./CommunicationSourceFilter";
import { useEntityEmails } from "@/features/email/api/client";
import { ActivityEmailComposer } from "./ActivityEmailComposer";
import { EmailCorrespondenceCard } from "@/features/email/components/EmailCorrespondenceCard";
import { Composer } from "@/features/messages/components/Composer";
import {
  MessageThread,
  type ThreadFeedEntry,
} from "@/features/messages/components/MessageThread";
import { ActivityFeed } from "./ActivityFeed";
import { ActivityFeedToolbar, messageActivityFilters } from "./ActivityFeedToolbar";
import { matchesActivityFilters, matchesActivityItem, type ActivityFilters } from "../lib/activityFeedFilters";
import { mapActivityEventsToDisplay } from "../mappers";
import { FormResponsePicker } from "@/features/forms/components/FormResponsePicker";
import { ComposeModeControl, type ComposeMode } from "./ComposeModeControl";
import { NoteComposerWithTemplate } from "@/shared/components/NoteComposerWithTemplate";
import { FormResponseDialog } from "@/features/feedback/components/FormResponseDialog";
import { isTiptapContentEmpty } from "@/shared/utils/plainTextToTiptapJson";
import { isMessageComposerSendShortcut } from "@/features/messages/utils/composerShortcut";
import {
  getMessagingDraftKey,
  usePersistedConversationDraft,
} from "@/features/messages/state/messagingUiStore";
import {
  useParentActivity,
  useStaffActivity,
  useStudentActivity,
  useFormResponseDialog,
  useEntityActivityNoteComposer,
  activityKeys,
} from "../hooks";
import {
  useEntityCommunicationContext,
  useEntityCommunicationMessages,
} from "../hooks/useEntityCommunication";
import {
  ACTIVITY_SOURCE_ID,
  EMAIL_SOURCE_ID,
  hasActivitySource,
  messageConversationSources,
  communicationActivityAt,
  communicationContactDetail,
  communicationFilterOptions,
  contactSourceId,
  childActivitySourceId,
  defaultRecipientId,
  groupConversationSourceId,
  sourcesAfterRecipientChange,
  type CommunicationEntityType,
  type CommunicationTimeSort,
} from "../lib/entityCommunication";

interface EntityCommunicationPanelProps {
  entityType: CommunicationEntityType;
  entityId: string;
  enabled?: boolean;
  allowForm?: boolean;
  recordActivity?: boolean;
  quickReplies?: boolean;
  quickReplyUnread?: boolean;
  hideHistoryToolbar?: boolean;
  className?: string;
  initialContactId?: string;
  initialDestinationAddress?: string;
  initialSenderId?: string;
  isSearching?: boolean;
  searchTerm?: string;
  onSearchTermChange?: (value: string) => void;
  onExitSearch?: () => void;
  renderHeader?: (filterControl: ReactNode) => ReactNode;
}

const noSources = "__none__";

function selectedSources(filters: ActivityFilters, defaults: string[]) {
  return filters.sources?.map(String).filter((source) => source !== noSources) ?? defaults;
}

function emailAddress(value: string) {
  return (value.match(/<([^>]+)>$/)?.[1] ?? value).trim().toLowerCase();
}

function activityQueryKey(
  entityType: CommunicationEntityType,
  entityId: string,
) {
  if (entityType === "student") return activityKeys.student(entityId);
  if (entityType === "staff") return activityKeys.staff(entityId);
  return activityKeys.parent(entityId);
}

export function EntityCommunicationPanel(props: EntityCommunicationPanelProps) {
  return (
    <EntityCommunicationContent
      key={`${props.entityType}:${props.entityId}:${props.initialContactId ?? ""}`}
      {...props}
    />
  );
}

function EntityCommunicationContent({
  entityType,
  entityId,
  enabled = true,
  allowForm = false,
  recordActivity = false,
  quickReplies = false,
  quickReplyUnread = false,
  hideHistoryToolbar = false,
  className,
  initialContactId,
  initialDestinationAddress,
  initialSenderId,
  isSearching,
  searchTerm,
  onSearchTermChange,
  onExitSearch,
  renderHeader,
}: EntityCommunicationPanelProps) {
  const queryClient = useQueryClient();
  const [preferredSenderId, setPreferredSenderId] = useState<string | null>(
    null,
  );
  const [mode, setMode] = useState<ComposeMode | "form">("message");
  const [timeSort, setTimeSort] = useState<CommunicationTimeSort>("logged");
  const [direction, setDirection] = useState<"asc" | "desc">("asc");
  const [filters, setFilters] = useState<ActivityFilters>(initialContactId ? messageActivityFilters : {});
  const [feedSearch, setFeedSearch] = useState("");
  const [destination, setDestination] = useState<string | null>(null);
  const context = useEntityCommunicationContext(entityType, entityId, enabled);
  const contacts = useMemo(
    () => context.data?.contacts ?? [],
    [context.data?.contacts],
  );
  const conversations = useMemo(
    () => context.data?.conversations ?? [],
    [context.data?.conversations],
  );
  const messageOnly = filters.scope?.includes("direct");
  const directSources = initialContactId
    ? messageConversationSources(initialContactId)
    : contacts.filter((contact) => contact.kind === entityType).map((contact) => contactSourceId(contact.id));
  const allDirectSources = [
    ACTIVITY_SOURCE_ID,
    EMAIL_SOURCE_ID,
    ...contacts.map((contact) => contactSourceId(contact.id)),
    ...conversations.filter((conversation) => conversation.is_group_chat)
      .map((conversation) => groupConversationSourceId(conversation.id)),
  ];
  const defaultSources = messageOnly ? directSources : allDirectSources;
  const { data: activityViews } = useQuickFilters("communication-activity-feed", undefined, true, !hideHistoryToolbar);
  const needsTotals = !hideHistoryToolbar && activityViews?.some((view) => savedViewShowsBadge(view.config) && !view.config.$seed_removed?.[0]);
  const allChildSources = (context.data?.children ?? []).map((child) => childActivitySourceId(child.id));
  const allowType = (prefix: string) =>
    !filters.type?.length || filters.type.some((value) => typeof value === "string" && value.startsWith(prefix));
  const sources = selectedSources(filters, defaultSources);
  const emailOnly = recordActivity && Boolean(filters.type?.length) &&
    filters.type?.every((value) => typeof value === "string" && value.startsWith("email:"));
  const emailRecipient = contacts.find((person) => person.kind === entityType && person.isCurrent && person.email)?.email ?? undefined;
  const conversationSourceId = (conversation: (typeof conversations)[number]) =>
    conversation.is_group_chat ? groupConversationSourceId(conversation.id) : contactSourceId(conversation.contact_id ?? "");
  const messageConversations = conversations.filter((conversation) => needsTotals || sources.includes(conversationSourceId(conversation)));
  const showMessages = allowType("message:") && messageConversations.some((conversation) => sources.includes(conversationSourceId(conversation)));
  const showEmails = sources.includes(EMAIL_SOURCE_ID) && allowType("email:");
  const loadMessages = showMessages || Boolean(needsTotals && messageConversations.length);
  const loadEmails = showEmails || Boolean(needsTotals);
  const messages = useEntityCommunicationMessages(messageConversations, enabled && loadMessages);
  const emails = useEntityEmails(entityType, entityId, enabled && loadEmails);
  const showActivity = hasActivitySource(sources);
  const wantsActivity = !filters.type?.length || filters.type.some((value) =>
    typeof value === "string" && !value.startsWith("message:") && !value.startsWith("email:"),
  );
  const showOwnActivity = wantsActivity && sources.includes(ACTIVITY_SOURCE_ID);
  const loadOwnActivity = showOwnActivity || Boolean(needsTotals);
  const childrenActivity = useChildrenActivity(
    context.data?.children ?? [],
    needsTotals ? allChildSources : wantsActivity ? sources : [],
    enabled,
  );
  const studentActivity = useStudentActivity(
    entityType === "student" ? entityId : null,
    enabled && loadOwnActivity,
  );
  const staffActivity = useStaffActivity(
    entityType === "staff" ? entityId : null,
    enabled && loadOwnActivity,
  );
  const parentActivity = useParentActivity(
    entityType === "parent" ? entityId : null,
    enabled && loadOwnActivity,
  );
  const activity =
    entityType === "student"
      ? studentActivity
      : entityType === "staff"
        ? staffActivity
        : parentActivity;
  const { selectedResponse, openFormResponse, closeFormResponse } =
    useFormResponseDialog();
  const noteComposer = useEntityActivityNoteComposer({
    targetType: entityType,
    targetId: entityId,
    activityQueryKey: activityQueryKey(entityType, entityId),
  });

  const filterOptions = communicationFilterOptions({
    includeEmail: true,
    children: context.data?.children,
    contacts: contacts.map((person) => ({
      ...person,
      detail: communicationContactDetail(person, entityType),
    })),
    groups: conversations
      .filter((conversation) => conversation.is_group_chat)
      .map((conversation) => ({
        id: conversation.id,
        label: conversation.group_chat_name || "Group texts",
      })),
  });
  const selected =
    destination ??
    initialContactId ??
    defaultRecipientId({ entityType, contacts });
  const contact = contacts.find((item) => item.id === selected) ?? null;
  const group = conversations.find(
    (conversation) =>
      conversation.id === selected && conversation.is_group_chat,
  );
  const viewingHistory = Boolean(
    contact && contact.kind === entityType && !contact.isCurrent,
  );

  const recipients = useMemo(
    () => [
      ...contacts.map((person) => ({
        id: person.id,
        label: person.label,
        detail: communicationContactDetail(person, entityType),
      })),
      ...conversations
        .filter((conversation) => conversation.is_group_chat)
        .map((conversation) => ({
          id: conversation.id,
          label: conversation.group_chat_name || "Existing group",
          detail: "Group",
        })),
    ],
    [contacts, conversations, entityType],
  );

  const draftKey =
    !showActivity || mode === "message"
      ? getMessagingDraftKey(
          group
            ? { kind: "group", conversationId: group.id }
            : { kind: "contact", contactId: contact?.id ?? null },
        )
      : null;
  const { draft, onDraftChange, onDraftClear } =
    usePersistedConversationDraft(draftKey);

  function sourceFor(conversationId: string) {
    const conversation = messageConversations.find(
      (item) => item.id === conversationId,
    );
    if (!conversation) return null;
    const person = contacts.find((item) => item.id === conversation.contact_id);
    return {
      id: conversationSourceId(conversation),
      category: `message:${conversation.is_group_chat ? "group" : person?.kind ?? entityType}`,
      label: person?.label ?? conversation.group_chat_name ?? "",
    };
  }

  const messageItems = messages.data?.pages.flatMap((page) => page.items) ?? [];
  const candidateMessages = quickReplies && !viewingHistory
    ? messageItems.filter((item) => !item.is_reaction && (
      group ? item.conversation_id === group.id : sourceFor(item.conversation_id)?.id === contactSourceId(contact?.id ?? "")
    ))
    : [];
  const latestMessage = candidateMessages.reduce<(typeof candidateMessages)[number] | undefined>(
    (latest, item) => !latest || (latest.created_at ?? "") < (item.created_at ?? "") ? item : latest, undefined,
  );
  const quickReplyThread: QuickReplyThread | null = latestMessage && (group || contact) && mode === "message" ? {
    target: group ? { kind: "conversation", id: group.id } : { kind: "contact", id: contact!.id },
    revision: `${latestMessage.id}:${latestMessage.updated_at ?? ""}`,
    unread: (quickReplyUnread && contact?.id === initialContactId) || candidateMessages.some((item) => item.direction === "INBOUND" && !item.read_at),
  } : null;
  const quickSuggestions = useQuickReplies(quickReplyThread);
  const emailItems = emails.data?.pages.flatMap((page) => page.items) ?? [];
  const visible = messageItems.filter((message) => {
    const source = sourceFor(message.conversation_id);
    return source && sources.includes(source.id) && matchesActivityFilters(
      filters, feedSearch, source.category, message.created_at ?? "",
      `${source.label} ${message.body}`,
    );
  });
  const ownEntries: ThreadFeedEntry[] = showOwnActivity
    ? (activity.data?.events ?? []).filter((event) => {
        const item = mapActivityEventsToDisplay(
          { ...activity.data!, events: [event] }, { timeBasis: timeSort },
        )[0];
        return item && matchesActivityItem(item, filters, feedSearch);
      }).map((event) => ({
        id: `event:${event.id}`,
        at: communicationActivityAt(event, timeSort),
        content: (
          <ActivityFeed
            chronological
            timeBasis={timeSort}
            data={{ ...activity.data!, events: [event] }}
            onOpenFormResponse={openFormResponse}
          />
        ),
      }))
    : [];

  const seenEvents = new Set(ownEntries.map((entry) => entry.id));
  const entries: ThreadFeedEntry[] = [...ownEntries];
  function emailMatches(email: (typeof emailItems)[number], criteria: ActivityFilters, search: string) {
    const participants = [email.sender, ...email.to, ...email.cc, ...email.bcc];
    const addresses = new Set(participants.map(emailAddress));
    const categories = new Set(
      contacts
        .filter((contact) => contact.email && addresses.has(emailAddress(contact.email)))
        .map((contact) => contact.kind),
    );
    if (!categories.size) categories.add(entityType);
    const at = email.sentAt ?? email.receivedAt ?? "";
    const text = [email.subject, email.bodyText, email.senderName, ...participants].join(" ");
    return [...categories].some((category) => matchesActivityFilters(criteria, search, `email:${category}`, at, text));
  }

  if (showEmails) {
    for (const email of emailItems) {
      if (!emailMatches(email, filters, feedSearch)) continue;
      const at = email.sentAt ?? email.receivedAt ?? "";
      entries.push({
        id: `email:${email.id}`,
        at,
        content: <EmailCorrespondenceCard message={email} />,
      });
    }
  }
  for (const { child, data } of childrenActivity.feeds) {
    if (!wantsActivity || !sources.includes(childActivitySourceId(child.id))) continue;
    for (const event of data.events) {
      const id = `event:${event.id}`;
      if (seenEvents.has(id)) continue;
      const item = mapActivityEventsToDisplay(
        { ...data, events: [event] }, { timeBasis: timeSort },
      )[0];
      if (!item || !matchesActivityItem(item, filters, feedSearch)) continue;
      seenEvents.add(id);
      entries.push({
        id,
        at: communicationActivityAt(event, timeSort),
        content: (
          <div>
            <p className="px-3 text-xs font-medium text-muted-foreground">
              {child.label} activity
            </p>
            <ActivityFeed
              chronological
              timeBasis={timeSort}
              data={{ ...data, events: [event] }}
              onOpenFormResponse={openFormResponse}
            />
          </div>
        ),
      });
    }
  }

  const waiting =
    (context.isLoading ||
      (showOwnActivity && activity.isLoading) ||
      childrenActivity.isLoading ||
      (showMessages && messages.isLoading) ||
      (showEmails && emails.isLoading)) &&
    visible.length === 0 &&
    entries.length === 0;
  const errorMessage =
    context.error?.message ||
    (showMessages ? messages.error?.message : "") ||
    (showEmails ? emails.error?.message : "") ||
    (showOwnActivity ? activity.error?.message : "") ||
    childrenActivity.error?.message ||
    "";

  const selectedChildHasMore = wantsActivity && childrenActivity.feeds.some(({ child, data }) =>
    sources.includes(childActivitySourceId(child.id)) && data.hasMore);
  const hasMore = Boolean(
    (showEmails && emails.hasNextPage) ||
    (showMessages && messages.hasNextPage) ||
    (showOwnActivity && activity.hasNextPage) ||
    selectedChildHasMore
  );
  const loadMore = () => {
    if (showEmails && emails.hasNextPage) void emails.fetchNextPage();
    if (showMessages && messages.hasNextPage) void messages.fetchNextPage();
    if (showOwnActivity && activity.hasNextPage) activity.fetchNextPage();
    if (selectedChildHasMore) childrenActivity.loadMore();
  };

  const totalsError = context.error || (loadMessages && messages.error) || (loadEmails && emails.error)
    || (loadOwnActivity && activity.error) || childrenActivity.error;
  const totalsPending = context.isLoading || (loadMessages && messages.isLoading) || (loadEmails && emails.isLoading)
    || (loadOwnActivity && activity.isLoading) || childrenActivity.isLoading
    || messages.isFetchingNextPage || emails.isFetchingNextPage || activity.isFetchingNextPage;
  const totalsHaveMore = (loadMessages && messages.hasNextPage) || (loadEmails && emails.hasNextPage)
    || (loadOwnActivity && activity.hasNextPage) || childrenActivity.hasMore;
  useEffect(() => {
    if (!enabled || !needsTotals || totalsPending || totalsError) return;
    if (loadMessages && messages.hasNextPage) void messages.fetchNextPage();
    if (loadEmails && emails.hasNextPage) void emails.fetchNextPage();
    if (loadOwnActivity && activity.hasNextPage) activity.fetchNextPage();
    if (childrenActivity.hasMore) childrenActivity.loadMore();
  }, [enabled, needsTotals, totalsPending, totalsError, loadMessages, loadEmails, loadOwnActivity, messages, emails, activity, childrenActivity]);

  function countViewMatches(criteria: ActivityFilters, timeBasis: CommunicationTimeSort) {
    if (!needsTotals || totalsPending || totalsHaveMore || totalsError) return null;
    const matchingSources = selectedSources(criteria, criteria.scope?.includes("direct") ? directSources : allDirectSources);
    const matches = new Set<string>();
    for (const message of messageItems) {
      const source = sourceFor(message.conversation_id);
      if (source && matchingSources.includes(source.id) &&
        matchesActivityFilters(criteria, "", source.category, message.created_at ?? "", "")) {
        matches.add(`message:${message.id}`);
      }
    }
    if (matchingSources.includes(EMAIL_SOURCE_ID)) {
      for (const email of emailItems) {
        if (emailMatches(email, criteria, "")) matches.add(`email:${email.id}`);
      }
    }
    const eventFeeds = [
      ...(matchingSources.includes(ACTIVITY_SOURCE_ID) && activity.data ? [activity.data] : []),
      ...childrenActivity.feeds.filter(({ child }) => matchingSources.includes(childActivitySourceId(child.id))).map(({ data }) => data),
    ];
    for (const feed of eventFeeds) {
      for (const item of mapActivityEventsToDisplay(feed, { timeBasis })) {
        if (matchesActivityItem(item, criteria, "")) matches.add(`activity:${item.id}`);
      }
    }
    return matches.size;
  }
  const { filtering, searching } = useActivityHistorySearch({
    filters, search: feedSearch, matches: visible.length + entries.length,
    cursor: [
      emails.data?.pages.length, messages.data?.pages.length, activity.data?.events.length,
      ...childrenActivity.feeds.map(({ data }) => data.events.length),
    ].join(":"),
    hasMore: hasMore && !errorMessage,
    pending: waiting || emails.isFetchingNextPage || messages.isFetchingNextPage ||
      activity.isFetchingNextPage || childrenActivity.isLoading,
    loadMore,
  });

  function recipientSourceId(id: string) {
    const groupConversation = conversations.find(
      (conversation) => conversation.id === id && conversation.is_group_chat,
    );
    return groupConversation
      ? groupConversationSourceId(groupConversation.id)
      : contactSourceId(id);
  }

  function selectRecipient(id: string) {
    setDestination(id);
    setPreferredSenderId(null);
    setFilters((current) => ({
      ...current,
      sources: sourcesAfterRecipientChange(selectedSources(current, defaultSources), recipientSourceId(id)),
    }));
  }

  const modeControl = showActivity ? (
    allowForm
      ? <ComposeModeControl allowForm value={mode} onValueChange={setMode} />
      : <ComposeModeControl value={mode === "form" ? "message" : mode} onValueChange={setMode} />
  ) : undefined;

  function withSource(
    current: ActivityFilters,
    currentSources: string[],
    optionId: string,
    checked: boolean,
  ) {
    const next = { ...current };
    if (checked && current.scope?.includes("direct")) {
      delete next.type;
      delete next.scope;
    }
    const nextSources = checked
      ? [...new Set([...currentSources, optionId])]
      : currentSources.filter((id) => id !== optionId);
    next.sources = nextSources.length ? nextSources : [noSources];
    return next;
  }
  const toggleSource = (optionId: string, checked: boolean) => {
    setFilters((current) => withSource(current, selectedSources(current, sources), optionId, checked));
  };
  const filterControl = <CommunicationSourceFilter options={filterOptions} sources={sources} onToggle={toggleSource} />;

  const recipientSelection = {
    options: recipients,
    selectedId: selected,
    onSelect: selectRecipient,
  };

  const invalidateActivity = () => {
    void queryClient.invalidateQueries({
      queryKey: activityQueryKey(entityType, entityId),
    });
  };

  return (
    <div
      className={cn("flex h-full min-h-0 flex-col overflow-hidden", className)}
    >
      {renderHeader ? (
        renderHeader(filterControl)
      ) : !recordActivity ? (
        <div className="flex shrink-0 justify-end border-b bg-background px-3 py-2">
          {filterControl}
        </div>
      ) : null}

      {!hideHistoryToolbar && <ActivityFeedToolbar
        className="shrink-0 border-b px-3 py-2"
        filters={filters}
        onFiltersChange={(next) => {
          if (next.type !== filters.type && filters.scope?.length) {
            const withoutScope = { ...next };
            delete withoutScope.scope;
            setFilters(withoutScope);
          } else {
            setFilters(next);
          }
        }}
        onViewApply={setFilters}
        search={feedSearch}
        onSearchChange={setFeedSearch}
        kind="communication"
        timeBasis={timeSort}
        onSortChange={(basis, order) => {
          setTimeSort(basis);
          setDirection(order);
        }}
        direction={direction}
        countViewMatches={(settings) => countViewMatches(settings.filters, settings.sortBy === "effective" ? "effective" : "logged")}
        displayContent={recordActivity ? ({ filters: draft, onChange }) => (
          <div className="space-y-2 pt-2">
            <p className="text-sm text-muted-foreground">Activity sources</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Activity sources">
              {filterOptions.map(({ id, label }) => {
                const draftSources = selectedSources(draft, draft.scope?.includes("direct") ? directSources : allDirectSources);
                const selected = draftSources.includes(id);
                return (
                  <Button
                    key={id}
                    size="sm"
                    type="button"
                    variant="outline"
                    className="h-7 rounded-full px-2.5 text-xs aria-pressed:bg-muted aria-pressed:text-foreground"
                    aria-pressed={selected}
                    onClick={() => onChange(withSource(draft, draftSources, id, !selected))}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>
          </div>
        ) : undefined}
      />}

      {errorMessage ? (
        <p
          role="alert"
          className="flex-shrink-0 px-3 py-2 text-sm text-destructive"
        >
          {errorMessage}
        </p>
      ) : null}

      {waiting ? (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
          Loading…
        </div>
      ) : (
        <MessageThread
          quickReplyFollowThrough={quickSuggestions.followThrough}
          isSearching={isSearching}
          searchTerm={searchTerm}
          onSearchTermChange={onSearchTermChange}
          onExitSearch={onExitSearch}
          onResentViaSms={setPreferredSenderId}
          feed={{
            key: `${entityType}:${entityId}:${timeSort}:${direction}:${sources.join(",")}`,
            direction,
            messages: visible,
            entries,
            emptyLabel: searching ? "Searching earlier activity…" : filtering ? (hasMore ? "No matching activity in the loaded history." : "No matching activity.") : "No activity yet.",
            loadMoreLabel: "Load earlier activity",
            hasMore: hasMore && !searching,
            loadMore,
            showConversationLabels:
              new Set(visible.map((message) => message.conversation_id)).size >
              1,
            labelForConversation: (id) => {
              const conversation = conversations.find((item) => item.id === id);
              if (!conversation) return undefined;
              if (conversation.is_group_chat)
                return conversation.group_chat_name ?? "Group";
              const person = contacts.find(
                (item) => item.id === conversation.contact_id,
              );
              if (!person) return undefined;
              return person.label;
            },
          }}
        />
      )}

      {recordActivity && <ActivityEmailComposer visible={Boolean(emailOnly)} recipient={emailRecipient} />}

      {!emailOnly && (showActivity && mode === "form" && allowForm ? (
        <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-t bg-background p-3">
          {modeControl}
          <FormResponsePicker respondent={{ type: entityType, id: entityId }} onSaved={invalidateActivity} />
        </div>
      ) : showActivity && mode === "note" ? (
        <div
          className="flex-shrink-0 border-t bg-background p-3"
          onKeyDownCapture={(event) => {
            if (
              !isMessageComposerSendShortcut(event) ||
              isTiptapContentEmpty(noteComposer.content)
            )
              return;
            event.preventDefault();
            void noteComposer.onSubmit();
          }}
        >
          <NoteComposerWithTemplate
            content={noteComposer.content}
            onChange={noteComposer.onChange}
            onSubmit={noteComposer.onSubmit}
            isSubmitting={noteComposer.isSubmitting}
            canPost={noteComposer.canPost}
            modeControl={modeControl}
          />
        </div>
      ) : viewingHistory ? (
        <div className="flex flex-shrink-0 items-center justify-between gap-2 border-t bg-background p-3">
          <p className="text-sm text-muted-foreground">
            Historical conversation. Select the current number to send new
            messages.
          </p>
          {modeControl}
          <ComposerRecipientSelector recipients={recipientSelection} />
        </div>
      ) : selected && (contact || group) ? (
        <Composer
          key={selected}
          quickReplyThread={quickReplyThread}
          quickSuggestions={quickSuggestions}
          contactId={contact?.id ?? null}
          conversationId={group?.id}
          groupChatId={group?.group_chat_id}
          preferredSenderId={preferredSenderId}
          initialSenderId={initialSenderId}
          initialDestinationAddress={
            contact?.id === initialContactId
              ? initialDestinationAddress
              : undefined
          }
          draft={draft}
          onDraftChange={onDraftChange}
          onDraftClear={onDraftClear}
          toolbarBeforeTemplate={modeControl}
          recipients={recipientSelection}
          onQueued={() => {
            void context.refetch();
            void messages.refetch();
          }}
        />
      ) : (
        <div className="flex flex-shrink-0 items-center justify-between gap-2 border-t bg-background p-3">
          <p className="text-sm text-muted-foreground">
            Add a phone number to send a text.
          </p>
          {modeControl}
          <ComposerRecipientSelector recipients={recipientSelection} />
        </div>
      ))}

      <FormResponseDialog
        response={selectedResponse}
        onClose={closeFormResponse}
        onUpdated={invalidateActivity}
        onDeleted={invalidateActivity}
      />
    </div>
  );
}
