"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { emptySuggestions, type QuickSuggestions, type ThreadTarget } from "./suggestions";

export type QuickReplyThread = {
  target: ThreadTarget;
  revision: string;
  unread: boolean;
};

function targetKey(target: ThreadTarget | null) {
  return target ? [target.kind, target.id, "senderId" in target ? target.senderId ?? "" : ""] : [];
}

async function load(target: ThreadTarget, includeReply: boolean, draft: string, signal: AbortSignal): Promise<QuickSuggestions> {
  const response = await fetch("/api/quick-replies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target, includeReply, draft }),
    signal,
  });
  if (!response.ok) return emptySuggestions;
  const result: QuickSuggestions = await response.json();
  return { ...result, followThrough: Array.isArray(result.followThrough) ? result.followThrough : [] };
}

export function useQuickReplies(thread: QuickReplyThread | null) {
  const target = thread?.target ?? null;
  const revision = thread?.revision;
  const [eligible, setEligible] = useState<string | null>(null);
  const identity = JSON.stringify(targetKey(target));
  if (thread?.unread && eligible !== identity) setEligible(identity);
  if (!thread && eligible) setEligible(null);
  const includeReply = Boolean(thread?.unread || eligible === identity);
  const query = useQuery({
    queryKey: ["quick-replies", ...targetKey(target), revision, includeReply],
    enabled: Boolean(target && revision),
    queryFn: ({ signal }) => target ? load(target, includeReply, "", signal) : emptySuggestions,
    staleTime: 25_000,
    retry: false,
  });
  return query.data ?? emptySuggestions;
}

export function useQuickReplyDraft(thread: QuickReplyThread | null | undefined, currentDraft: string) {
  const draft = currentDraft.trim().slice(0, 1800);
  const [settled, setSettled] = useState("");
  useEffect(() => {
    if (!draft || !thread?.revision) return;
    const timeout = window.setTimeout(() => setSettled(draft), 1100);
    return () => window.clearTimeout(timeout);
  }, [draft, thread?.revision]);
  const target = thread?.target ?? null;
  const query = useQuery({
    queryKey: ["quick-reply-draft", ...targetKey(target), thread?.revision, settled],
    queryFn: ({ signal }) => target ? load(target, false, settled, signal) : emptySuggestions,
    enabled: Boolean(target && settled && settled === draft && thread?.revision),
    retry: false,
    staleTime: 60_000,
    gcTime: 60_000,
  });
  return draft ? (settled === draft ? query.data : undefined) : undefined;
}

export function useRefreshQuickReplies() {
  const queryClient = useQueryClient();
  return () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["quick-replies"] }),
    queryClient.invalidateQueries({ queryKey: ["quick-reply-draft"] }),
  ]);
}
