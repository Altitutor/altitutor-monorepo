"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { quickReplyChannel, quickReplySettingsKey, type QuickReplyConfiguration } from "./settings";
import { emptySuggestions, type QuickSuggestions, type ThreadTarget } from "./suggestions";

export type QuickReplyThread = {
  target: ThreadTarget;
  revision: string;
  unread: boolean;
};

function targetKey(target: ThreadTarget | null) {
  return target ? [target.kind, target.id, "senderId" in target ? target.senderId ?? "" : ""] : [];
}

async function load(
  target: ThreadTarget,
  settingsRevision: string,
  includeReply: boolean,
  draft: string,
  signal: AbortSignal,
) {
  const response = await fetch("/api/quick-replies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target, settingsRevision, includeReply, draft }),
    signal,
  });
  if (response.status === 409) return null;
  if (!response.ok) return emptySuggestions;
  const result: QuickSuggestions = await response.json();
  return { ...result, followThrough: Array.isArray(result.followThrough) ? result.followThrough : [] };
}

function useQuickReplyChannel(target: ThreadTarget | null) {
  const query = useQuery({
    queryKey: quickReplySettingsKey,
    enabled: Boolean(target),
    queryFn: async ({ signal }): Promise<QuickReplyConfiguration> => {
      const response = await fetch("/api/quick-replies", { signal });
      if (!response.ok) throw new Error("Quick reply settings are unavailable.");
      return response.json();
    },
    staleTime: 20_000,
    refetchInterval: 30_000,
    retry: false,
  });
  if (!target || !query.data || query.isError) return undefined;
  return { ...query.data[quickReplyChannel(target)], revision: query.data.revision };
}

function useLoadQuickReplies() {
  const queryClient = useQueryClient();
  return async (...args: Parameters<typeof load>) => {
    const suggestions = await load(...args);
    if (suggestions === null) void queryClient.invalidateQueries({ queryKey: quickReplySettingsKey });
    return suggestions ?? emptySuggestions;
  };
}

export function useQuickReplies(thread: QuickReplyThread | null) {
  const target = thread?.target ?? null;
  const settings = useQuickReplyChannel(target);
  const loadSuggestions = useLoadQuickReplies();
  const revision = thread?.revision;
  const [eligible, setEligible] = useState<string | null>(null);
  const identity = JSON.stringify(targetKey(target));
  if (thread?.unread && eligible !== identity) setEligible(identity);
  if (!thread && eligible) setEligible(null);
  const includeReply = Boolean(thread?.unread || eligible === identity);
  const query = useQuery({
    queryKey: ["quick-replies", ...targetKey(target), revision, includeReply, settings?.revision],
    enabled: Boolean(settings?.enabled && target && revision),
    queryFn: ({ signal }) => target && settings ? loadSuggestions(target, settings.revision, includeReply, "", signal) : emptySuggestions,
    staleTime: 25_000,
    retry: false,
  });
  return settings?.enabled ? query.data ?? emptySuggestions : emptySuggestions;
}

export function useQuickReplyDraft(thread: QuickReplyThread | null | undefined, currentDraft: string) {
  const target = thread?.target ?? null;
  const settings = useQuickReplyChannel(target);
  const loadSuggestions = useLoadQuickReplies();
  const draft = currentDraft.trim().slice(0, 1800);
  const [settled, setSettled] = useState("");
  useEffect(() => {
    if (!settings?.enabled || !draft || !thread?.revision) return;
    const timeout = window.setTimeout(() => setSettled(draft), 1100);
    return () => window.clearTimeout(timeout);
  }, [draft, settings?.enabled, thread?.revision]);
  const query = useQuery({
    queryKey: ["quick-reply-draft", ...targetKey(target), thread?.revision, settled, settings?.revision],
    queryFn: ({ signal }) => target && settings ? loadSuggestions(target, settings.revision, false, settled, signal) : emptySuggestions,
    enabled: Boolean(settings?.enabled && target && settled && settled === draft && thread?.revision),
    retry: false,
    staleTime: 60_000,
    gcTime: 60_000,
  });
  return settings?.enabled && draft && settled === draft ? query.data : undefined;
}

export function useRefreshQuickReplies() {
  const queryClient = useQueryClient();
  return () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["quick-replies"] }),
    queryClient.invalidateQueries({ queryKey: ["quick-reply-draft"] }),
  ]);
}
