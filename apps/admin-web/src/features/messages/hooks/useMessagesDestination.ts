"use client";

import { useEffect, useState } from "react";
import { getSupabaseClient } from "@/shared/lib/supabase/client";
import type { ConversationSelection } from "../types";
import {
  readMessagesRoute,
  resolveMessagesConversation,
  selectMessagesDestination,
} from "../lib/messages-destination";

type Navigation = {
  push: (href: string) => void;
  replace: (href: string) => void;
};

/** Owns selection lifetime; pane hosts still execute navigation and retain editors. */
export function useMessagesDestination(
  searchParams: { toString(): string },
  router: Navigation,
) {
  const { contactId, groupId, conversationId, messageId, focus } =
    readMessagesRoute(searchParams);
  const [activeContactId, setActiveContactId] = useState<string | null>(
    contactId,
  );
  const [activeGroupId, setActiveGroupId] = useState<string | null>(groupId);
  const [intent, setIntent] = useState<Extract<
    ConversationSelection,
    { kind: "contact" }
  > | null>(null);
  const [mobileView, setMobileView] = useState<"list" | "thread">(
    contactId || groupId || conversationId ? "thread" : "list",
  );

  useEffect(() => {
    if (conversationId && !contactId && !groupId) {
      let current = true;
      getSupabaseClient()
        .from("conversations")
        .select("contact_id,is_group_chat")
        .eq("id", conversationId)
        .maybeSingle<{ contact_id: string | null; is_group_chat: boolean }>()
        .then(({ data }) => {
          if (!current) return;
          const resolved = resolveMessagesConversation(searchParams, data);
          if (!resolved) return;
          if (resolved.selection.kind === "group") {
            setActiveGroupId(resolved.selection.conversationId);
            setActiveContactId(null);
          } else {
            setActiveContactId(resolved.selection.contactId);
            setActiveGroupId(null);
          }
          if (resolved.replaceHref) router.replace(resolved.replaceHref);
        });
      return () => {
        current = false;
      };
    }
  }, [conversationId, contactId, groupId, searchParams, router, messageId]);

  useEffect(() => {
    // View selection historically uses truthiness, unlike pane identity parsing.
    if (contactId) {
      setActiveContactId(contactId);
      setActiveGroupId(null);
    } else if (groupId) {
      setActiveGroupId(groupId);
      setActiveContactId(null);
    } else if (!conversationId) {
      setActiveContactId(null);
      setActiveGroupId(null);
    }
    setMobileView(contactId || groupId || conversationId ? "thread" : "list");
  }, [contactId, groupId, conversationId]);

  return {
    activeContactId,
    activeGroupId,
    mobileView,
    targetMessageId: messageId,
    conversationParam: conversationId,
    focus,
    composeIntent: intent?.contactId === activeContactId ? intent : null,
    select(selection: ConversationSelection) {
      setIntent(selection.kind === "contact" ? selection : null);
      setMobileView("thread");
      setActiveContactId(
        selection.kind === "contact" ? selection.contactId : null,
      );
      setActiveGroupId(
        selection.kind === "group" ? selection.conversationId : null,
      );
      router.push(selectMessagesDestination(searchParams, selection));
    },
    back() {
      router.push(selectMessagesDestination(searchParams, null));
    },
  };
}
