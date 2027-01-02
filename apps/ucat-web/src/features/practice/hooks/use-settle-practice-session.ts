"use client";

import { useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/features/auth/hooks/use-auth";
import { useActiveExamAttempt } from "@/features/exam-attempts/context/active-exam-attempt-context";
import {
  fetchPracticeAttemptDetail,
  practiceAttemptDetailQueryKey,
} from "@/features/progress/hooks/use-practice-attempt-detail";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { clearPracticeCompletion } from "@/features/practice/lib/session-storage";

export function useSettlePracticeSession() {
  const { user, isLoading } = useAuth();
  const accountId = isLoading ? null : user?.id ?? null;
  const currentAccount = useRef(accountId);
  currentAccount.current = accountId;
  const queryClient = useQueryClient();
  const { retirePracticeAttempt } = useActiveExamAttempt();

  return useCallback(async (sessionId: string, outcome: "completed" | "ended") => {
    if (!accountId || currentAccount.current !== accountId) return false;
    const session = await getSupabaseBrowserClient().auth.getSession()
      .then(({ data }) => data.session)
      .catch(() => null);
    if (session?.user.id !== accountId || currentAccount.current !== accountId) return false;

    clearPracticeCompletion(accountId, sessionId);
    retirePracticeAttempt(sessionId);

    const detailKey = practiceAttemptDetailQueryKey(sessionId);
    for (const queryKey of [
      ["ucat", "activity"],
      ["ucat-quota-usage"],
      ["ucat-study-plan"],
      ["ucat", "practice-question-timing", sessionId],
      ["ucat", "progress", "attempts"],
      ["ucat", "progress", "summary"],
      ["ucat", "progress", "section"],
      ["ucat", "progress", "series"],
    ]) {
      void queryClient.invalidateQueries({ queryKey });
    }
    void queryClient.cancelQueries({ queryKey: detailKey, exact: true });
    void queryClient.invalidateQueries({ queryKey: detailKey, exact: true, refetchType: "none" });
    if (outcome === "completed") {
      void queryClient.prefetchQuery({
        queryKey: detailKey,
        queryFn: () => fetchPracticeAttemptDetail(sessionId),
      });
    }
    return true;
  }, [accountId, queryClient, retirePracticeAttempt]);
}
