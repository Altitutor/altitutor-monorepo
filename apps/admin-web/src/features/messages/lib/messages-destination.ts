import type { ConversationSelection } from "../types";

type MessagesTarget =
  | ConversationSelection
  | { kind: "conversation"; conversationId: string; messageId?: string };

/** Destination meaning shared by link producers, pane hosts and the Messages view. */
export function messagesDestination(target: MessagesTarget) {
  const id =
    target.kind === "contact" ? target.contactId : target.conversationId;
  const key =
    target.kind === "contact"
      ? "contact"
      : target.kind === "group"
        ? "group"
        : "conversation";
  const query =
    `${key}=${encodeURIComponent(id)}` +
    (target.kind === "conversation" && target.messageId !== undefined
      ? `&message=${encodeURIComponent(target.messageId)}`
      : "");
  return { id, query, href: `/messages?${query}` };
}

type Query = string | { toString(): string };

export function readMessagesRoute(query: Query) {
  const params = new URLSearchParams(query.toString());
  return {
    contactId: params.get("contact"),
    groupId: params.get("group"),
    conversationId: params.get("conversation"),
    messageId: params.get("message"),
    focus: params.get("focus"),
  };
}

/** Pane identity deliberately uses nullish precedence, including empty values. */
export function messagesDestinationId(query: Query, fallback?: string) {
  const route = readMessagesRoute(query);
  return route.contactId ?? route.groupId ?? route.conversationId ?? fallback;
}

export function restoreMessagesDestination(query: Query, fallback?: string) {
  const id = messagesDestinationId(query, fallback);
  if (!id?.trim()) return null;
  const params = new URLSearchParams(query.toString());
  if (!messagesDestinationId(params)) params.set("contact", id);
  return { id, query: params.toString() };
}

/** A new selection supersedes only destination keys, never list settings. */
export function selectMessagesDestination(
  query: Query,
  selection: ConversationSelection | null,
) {
  const params = new URLSearchParams(query.toString());
  for (const key of ["contact", "conversation", "group", "message", "focus"])
    params.delete(key);
  if (selection) {
    const destination = new URLSearchParams(
      messagesDestination(selection).query,
    );
    destination.forEach((value, key) => params.set(key, value));
  }
  return params.toString() ? `/messages?${params}` : "/messages";
}

type ConversationIdentity = {
  contact_id: string | null;
  is_group_chat: boolean;
};

/** Legacy groups and message references intentionally retain their original URL. */
export function resolveMessagesConversation(
  query: Query,
  row: ConversationIdentity | null,
) {
  const route = readMessagesRoute(query);
  if (!route.conversationId || !row) return null;
  if (row.is_group_chat) {
    return {
      selection: {
        kind: "group" as const,
        conversationId: route.conversationId,
      },
      replaceHref: null,
    };
  }
  if (!row.contact_id) return null;
  const params = new URLSearchParams(query.toString());
  params.delete("conversation");
  params.set("contact", row.contact_id);
  return {
    selection: { kind: "contact" as const, contactId: row.contact_id },
    replaceHref: route.messageId ? null : `/messages?${params}`,
  };
}
