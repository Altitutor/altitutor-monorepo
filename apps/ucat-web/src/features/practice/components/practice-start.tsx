"use client";

import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import {
  createAndPersistPracticeSession,
  type PracticeSessionStartInput,
} from "@/features/practice/api/create-practice-session";
import { PracticeReducedStartDialog } from "@/features/practice/components/practice-reduced-start-dialog";
import { evaluatePracticeQuotaPreflight } from "@/features/practice/lib/practice-quota-preflight";
import { useConfirmedExamAttemptDiscard } from "@/features/exam-attempts/hooks/use-confirmed-exam-attempt-discard";
import { ExamAttemptConflictDialog } from "@/features/exam-attempts/components/exam-attempt-conflict-dialog";
import type { ActiveExamAttempt } from "@/lib/ucat/exam-attempt/types";
import { QuotaExceededError } from "@/lib/ucat/quota/parse-quota-error";
import { useActiveExamAttempt } from "@/features/exam-attempts/context/active-exam-attempt-context";
import { isAttemptAtResults } from "@/features/exam-attempts/lib/banner-copy";
import { useQuotaLimitDialog } from "@/features/ucat-access/context/upsell-dialog-context";
import { useQuotaUsage } from "@/features/ucat-access/hooks/use-quota-usage";

export function usePracticeStart() {
  const router = useRouter();
  const { active: activeExamAttempt, isLoading: activeAttemptLoading } =
    useActiveExamAttempt();
  const { data: quota } = useQuotaUsage();
  const { openQuotaLimit } = useQuotaLimitDialog();
  const [conflictActive, setConflictActive] =
    useState<ActiveExamAttempt | null>(null);
  const pendingStartRef = useRef<PracticeSessionStartInput | null>(null);
  const [reducedStart, setReducedStart] = useState<{
    input: PracticeSessionStartInput;
    requestedCount: number;
    remainingCount: number;
    canNavigate: () => boolean;
  } | null>(null);
  const practiceQuota = quota?.areas.find((area) => area.area === "practice");
  const freeQuestionLimit =
    quota?.onlineTier === "free" && !quota.isQuotaExempt && practiceQuota
      ? Math.max(0, practiceQuota.limit - practiceQuota.used)
      : null;

  const startMutation = useMutation({
    mutationFn: ({
      input,
    }: {
      input: PracticeSessionStartInput;
      canNavigate: () => boolean;
    }) => createAndPersistPracticeSession(input),
    onSuccess: (_data, { canNavigate }) => {
      if (canNavigate()) router.push("/exam");
    },
    onError: (error) => {
      if (error instanceof QuotaExceededError) {
        openQuotaLimit(error.payload, {
          dismissAction: { label: "Dismiss", variant: "dismiss" },
        });
      }
    },
  });

  const startWithQuotaPreflight = useCallback(
    async (
      input: PracticeSessionStartInput,
      canNavigate: () => boolean = () => true,
    ) => {
      const preflight = evaluatePracticeQuotaPreflight(quota, input);

      switch (preflight.status) {
        case "ok":
          await startMutation.mutateAsync({ input, canNavigate });
          return;
        case "atLimit":
          openQuotaLimit(
            {
              code: "QUOTA_EXCEEDED",
              area: "practice",
              used: preflight.used,
              limit: preflight.limit,
              period: preflight.period,
            },
            {
              dismissAction: { label: "Dismiss", variant: "dismiss" },
            },
          );
          return;
        case "reduce":
          setReducedStart({
            input: { ...input, payload: preflight.payload },
            requestedCount: preflight.requestedCount,
            remainingCount: preflight.remainingCount,
            canNavigate,
          });
          return;
        default: {
          const _exhaustive: never = preflight;
          return _exhaustive;
        }
      }
    },
    [openQuotaLimit, quota, startMutation],
  );

  function start(input: PracticeSessionStartInput) {
    startMutation.reset();
    if (activeExamAttempt && !isAttemptAtResults(activeExamAttempt)) {
      pendingStartRef.current = input;
      setConflictActive(activeExamAttempt);
      return;
    }

    void startWithQuotaPreflight(input).catch(() => undefined);
  }

  const discard = useConfirmedExamAttemptDiscard({
    target: conflictActive,
    onConfirmed: async (canNavigate) => {
      const input = pendingStartRef.current;
      if (!input) return;
      await startWithQuotaPreflight(input, canNavigate);
      pendingStartRef.current = null;
      setConflictActive(null);
    },
  });

  function cancelConflict() {
    if (discard.pending) return;
    setConflictActive(null);
    pendingStartRef.current = null;
  }

  function confirmReducedStart() {
    if (!reducedStart) return;
    startMutation.mutate({
      input: reducedStart.input,
      canNavigate: reducedStart.canNavigate,
    });
    setReducedStart(null);
  }

  return {
    start,
    error: startMutation.error instanceof QuotaExceededError ? null : startMutation.error,
    freeQuestionLimit,
    isStarting: startMutation.isPending,
    activeAttemptLoading,
    conflictActive,
    isDiscarding: discard.pending,
    discardError: discard.error,
    confirmDiscard: discard.confirm,
    cancelConflict,
    reducedStart,
    confirmReducedStart,
    cancelReducedStart: () => setReducedStart(null),
  };
}

export function PracticeStartDialogs({
  practiceStart,
}: {
  practiceStart: ReturnType<typeof usePracticeStart>;
}) {
  const { conflictActive, reducedStart } = practiceStart;
  return (
    <>
      <ExamAttemptConflictDialog
        open={conflictActive != null}
        active={conflictActive}
        pendingLabel="new practice session"
        isDiscarding={practiceStart.isDiscarding}
        error={practiceStart.discardError}
        onDiscardAndContinue={() => void practiceStart.confirmDiscard()}
        onCancel={practiceStart.cancelConflict}
      />
      <PracticeReducedStartDialog
        open={reducedStart != null}
        requestedCount={reducedStart?.requestedCount ?? 0}
        remainingCount={reducedStart?.remainingCount ?? 0}
        isPending={practiceStart.isStarting}
        onCancel={practiceStart.cancelReducedStart}
        onConfirm={practiceStart.confirmReducedStart}
      />
    </>
  );
}
