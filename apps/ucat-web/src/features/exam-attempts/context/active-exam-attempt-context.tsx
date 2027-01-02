"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ActiveExamAttempt } from "@/lib/ucat/exam-attempt/types";
import { fetchActiveExamAttempt } from "@/features/exam-attempts/api/exam-attempts-api";
import { isAttemptAtResults } from "@/features/exam-attempts/lib/banner-copy";
import { resolveActiveExamAttemptFromSources } from "@/features/exam-attempts/lib/active-exam-attempt-state";

type ActiveExamAttemptContextValue = {
  active: ActiveExamAttempt | null;
  isLoading: boolean;
  refresh: () => Promise<void>;
  setLocal: (attempt: ActiveExamAttempt) => void;
  updateLocal: (
    attemptId: string,
    patch: Partial<ActiveExamAttempt>,
  ) => void;
  clearLocal: () => void;
  retirePracticeAttempt: (practiceSessionId: string) => void;
};

const ActiveExamAttemptContext =
  createContext<ActiveExamAttemptContextValue | null>(null);

const activeAttemptKey = ["ucat", "active-exam-attempt"] as const;

export function ActiveExamAttemptProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [localActive, setLocalActive] = useState<ActiveExamAttempt | null>(null);
  const [completedNotice, setCompletedNotice] =
    useState<ActiveExamAttempt | null>(null);
  const retiredPracticeAttempts = useRef(new Set<string>());
  const isRetiredPractice = useCallback(
    (attempt: ActiveExamAttempt | null | undefined) =>
      attempt?.kind === "practice" && retiredPracticeAttempts.current.has(attempt.attemptId),
    [],
  );
  const query = useQuery({
    queryKey: activeAttemptKey,
    queryFn: async () => {
      const attempt = await fetchActiveExamAttempt();
      if (!isRetiredPractice(attempt)) return attempt;

      // A request started before settlement must not revive the old attempt
      // or replace a different attempt that has since been cached.
      const current = queryClient.getQueryData<ActiveExamAttempt | null>(activeAttemptKey);
      return isRetiredPractice(current) ? null : current ?? null;
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (query.data && isAttemptAtResults(query.data)) {
      setLocalActive(query.data);
      setCompletedNotice(query.data);
    } else if (query.data) {
      setLocalActive(query.data);
      setCompletedNotice(null);
    } else if (query.data === null) {
      // Successful empty fetch must drop stale local/completed fallbacks.
      setLocalActive(null);
      setCompletedNotice(null);
    }
  }, [query.data]);

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({
      queryKey: activeAttemptKey,
    });
  }, [queryClient]);

  const clearLocal = useCallback(() => {
    setLocalActive(null);
    setCompletedNotice(null);
    queryClient.setQueryData(activeAttemptKey, null);
  }, [queryClient]);

  const retirePracticeAttempt = useCallback((practiceSessionId: string) => {
    retiredPracticeAttempts.current.add(practiceSessionId);
    const matches = (attempt?: ActiveExamAttempt | null) =>
      attempt?.kind === "practice" && attempt.attemptId === practiceSessionId;

    setLocalActive((current) => matches(current) ? null : current);
    setCompletedNotice((current) => matches(current) ? null : current);
    if (matches(queryClient.getQueryData<ActiveExamAttempt | null>(activeAttemptKey))) {
      queryClient.setQueryData(activeAttemptKey, null);
    }
  }, [queryClient]);

  const setLocal = useCallback(
    (attempt: ActiveExamAttempt) => {
      if (isRetiredPractice(attempt)) return;
      setLocalActive(attempt);
      queryClient.setQueryData(activeAttemptKey, attempt);
    },
    [isRetiredPractice, queryClient],
  );

  const updateLocal = useCallback(
    (attemptId: string, patch: Partial<ActiveExamAttempt>) => {
      setLocalActive((current) =>
        current?.attemptId === attemptId ? { ...current, ...patch } : current,
      );
      queryClient.setQueryData<ActiveExamAttempt | null>(
        activeAttemptKey,
        (current) =>
          current?.attemptId === attemptId ? { ...current, ...patch } : current,
      );
    },
    [queryClient],
  );

  const resolvedActive = resolveActiveExamAttemptFromSources({
    queryData: query.data,
    localActive,
    completedNotice,
  });
  const active = isRetiredPractice(resolvedActive) ? null : resolvedActive;

  const value = useMemo(
    () => ({
      active,
      isLoading: query.isLoading,
      refresh,
      setLocal,
      updateLocal,
      clearLocal,
      retirePracticeAttempt,
    }),
    [
      active,
      query.isLoading,
      refresh,
      setLocal,
      updateLocal,
      clearLocal,
      retirePracticeAttempt,
    ],
  );

  return (
    <ActiveExamAttemptContext.Provider value={value}>
      {children}
    </ActiveExamAttemptContext.Provider>
  );
}

export function useActiveExamAttempt() {
  const ctx = useContext(ActiveExamAttemptContext);
  if (!ctx) {
    throw new Error(
      "useActiveExamAttempt must be used within ActiveExamAttemptProvider",
    );
  }
  return ctx;
}
