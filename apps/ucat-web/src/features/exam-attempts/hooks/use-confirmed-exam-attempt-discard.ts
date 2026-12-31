"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  discardExamAttempt,
  fetchActiveExamAttempt,
} from "../api/exam-attempts-api";
import {
  clearLegacyPracticeCompletion,
  clearPracticeCompletion,
  clearPracticeSession,
  getPracticeSession,
} from "@/features/practice/lib/session-storage";
import type { ActiveExamAttempt } from "@/lib/ucat/exam-attempt/types";

type PendingDiscard = {
  promise: Promise<void>;
  confirmed: boolean;
  completed: boolean;
  error: string | null;
};
const pendingByClient = new WeakMap<QueryClient, Map<string, PendingDiscard>>();

const activeKey = ["ucat", "active-exam-attempt"] as const;

export function useConfirmedExamAttemptDiscard({
  target,
  onConfirmed,
}: {
  target: ActiveExamAttempt | null;
  onConfirmed: (canNavigate: () => boolean) => void | Promise<void>;
}) {
  const client = useQueryClient();
  const pathname = usePathname();
  const targetKey = target ? `${target.kind}:${target.attemptId}` : null;
  const current = useRef({ pathname, targetKey });
  current.current = { pathname, targetKey };
  const mounted = useRef(false);
  const navigation = useRef(0);
  useEffect(() => {
    mounted.current = true;
    const leave = () => {
      navigation.current += 1;
    };
    window.addEventListener("popstate", leave);
    window.addEventListener("pagehide", leave);
    return () => {
      mounted.current = false;
      leave();
      window.removeEventListener("popstate", leave);
      window.removeEventListener("pagehide", leave);
    };
  }, []);
  const confirmedRef = useRef<string | null>(null);
  const completedRef = useRef<string | null>(null);
  const requestRef = useRef<Promise<void> | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [targetKey, pathname]);

  function confirm(): Promise<void> {
    if (requestRef.current) return requestRef.current;
    if (!target) return Promise.resolve();
    const key = `${target.kind}:${target.attemptId}`;
    const startedNavigation = navigation.current;
    const canNavigate = () =>
      mounted.current &&
      navigation.current === startedNavigation &&
      current.current.pathname === pathname;
    const isCurrent = () => canNavigate() && current.current.targetKey === key;
    if (completedRef.current === key) return Promise.resolve();
    setPending(true);
    setError(null);
    let operations = pendingByClient.get(client);
    if (!operations) {
      operations = new Map();
      pendingByClient.set(client, operations);
    }
    const shared = operations.get(key);
    if (shared) {
      const joined = shared.promise
        .then(() => {
          if (shared.confirmed) confirmedRef.current = key;
          if (shared.completed) completedRef.current = key;
          if (isCurrent()) setError(shared.error);
        })
        .finally(() => {
          requestRef.current = null;
          if (mounted.current) setPending(false);
        });
      requestRef.current = joined;
      return joined;
    }
    const operation: PendingDiscard = {
      promise: Promise.resolve(),
      confirmed: confirmedRef.current === key,
      completed: false,
      error: null,
    };
    const reportError = (message: string) => {
      operation.error = message;
      if (isCurrent()) setError(message);
    };
    const request = (async () => {
      try {
        if (confirmedRef.current !== key) {
          const { practiceAccountId } = await discardExamAttempt({
            kind: target.kind,
            attemptId: target.attemptId,
          });
          if (target.kind === "practice" && practiceAccountId) {
            clearPracticeCompletion(practiceAccountId, target.attemptId);
            clearLegacyPracticeCompletion(target.attemptId);
          }
          confirmedRef.current = key;
          operation.confirmed = true;
        }
        const matches = (value: ActiveExamAttempt | null | undefined) =>
          value?.kind === target.kind && value.attemptId === target.attemptId;
        if (matches(client.getQueryData<ActiveExamAttempt | null>(activeKey))) {
          await client.cancelQueries({ queryKey: activeKey });
          client.setQueryData<ActiveExamAttempt | null>(activeKey, (current) =>
            matches(current) ? null : current,
          );
        }
        if (
          target.kind === "practice" &&
          getPracticeSession()?.sessionId === target.attemptId
        )
          clearPracticeSession();
        if (client.getQueryData<ActiveExamAttempt | null>(activeKey)) {
          reportError(
            "This attempt was discarded, but another attempt is active. Please review it before continuing.",
          );
          return;
        }
        const revision = client.getQueryState(activeKey)?.dataUpdateCount;
        const refreshed = await fetchActiveExamAttempt();
        if (client.getQueryState(activeKey)?.dataUpdateCount !== revision) {
          if (
            client.getQueryData<ActiveExamAttempt | null>(activeKey) !== null
          ) {
            reportError(
              "This attempt was discarded, but the active attempt changed. Please review it before continuing.",
            );
            return;
          }
          // A concurrent authoritative null wins over this older refresh.
        } else {
          if (matches(refreshed)) {
            reportError(
              "This attempt was discarded, but its latest status couldn't be confirmed. Please try again.",
            );
            return;
          }
          client.setQueryData(activeKey, refreshed);
          if (refreshed !== null) {
            reportError(
              "This attempt was discarded, but another attempt is active. Please review it before continuing.",
            );
            return;
          }
        }
        if (!isCurrent()) return;
        await onConfirmed(canNavigate);
        completedRef.current = key;
        operation.completed = true;
      } catch {
        reportError(
          confirmedRef.current === key
            ? "This attempt was discarded, but we couldn't finish the next step. Please try again."
            : "We couldn't discard this attempt. Please try again.",
        );
      } finally {
        operations.delete(key);
        requestRef.current = null;
        if (mounted.current) setPending(false);
      }
    })();
    operation.promise = request;
    operations.set(key, operation);
    requestRef.current = request;
    return request;
  }
  return { confirm, pending, error };
}
