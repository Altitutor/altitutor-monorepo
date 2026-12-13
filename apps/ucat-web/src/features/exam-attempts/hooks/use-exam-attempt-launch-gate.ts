"use client";

import { useEffect, useState } from "react";
import { useConfirmedExamAttemptDiscard } from "./use-confirmed-exam-attempt-discard";
import { useActiveExamAttempt } from "@/features/exam-attempts/context/active-exam-attempt-context";
import { getLaunchConflictAttempt } from "@/features/exam-attempts/lib/active-exam-attempt-state";
import { isAttemptAtResults } from "@/features/exam-attempts/lib/banner-copy";
import type {
  ActiveExamAttempt,
  ExamAttemptKind,
} from "@/lib/ucat/exam-attempt/types";

type LaunchGateStatus = "checking" | "allowed" | "blocked";

export function useExamAttemptLaunchGate(
  kind: ExamAttemptKind | null,
  resourceId: string | undefined,
) {
  const { active, isLoading, clearLocal } = useActiveExamAttempt();
  const [status, setStatus] = useState<LaunchGateStatus>(
    kind && resourceId ? "checking" : "allowed",
  );
  const [conflictActive, setConflictActive] =
    useState<ActiveExamAttempt | null>(null);
  const discard = useConfirmedExamAttemptDiscard({
    target: conflictActive,
    onConfirmed: () => {
      setConflictActive(null);
      setStatus("allowed");
    },
  });

  useEffect(() => {
    if (!kind || !resourceId) {
      setStatus("allowed");
      setConflictActive(null);
      return;
    }

    if (discard.pending || discard.error) return;

    if (isLoading) {
      setStatus("checking");
      return;
    }

    if (active && isAttemptAtResults(active)) {
      clearLocal();
      setConflictActive(null);
      setStatus("allowed");
      return;
    }

    const conflict = getLaunchConflictAttempt(active, kind, resourceId);
    if (!conflict) {
      setConflictActive(null);
      setStatus("allowed");
      return;
    }

    setConflictActive(conflict);
    setStatus("blocked");
  }, [
    kind,
    resourceId,
    active,
    isLoading,
    discard.pending,
    discard.error,
    clearLocal,
  ]);

  return {
    launchAllowed: status === "allowed",
    isCheckingLaunch: status === "checking",
    conflictActive: status === "blocked" ? conflictActive : null,
    isDiscardingConflict: discard.pending,
    discardError: discard.error,
    discardConflictAndContinue: discard.confirm,
  };
}
