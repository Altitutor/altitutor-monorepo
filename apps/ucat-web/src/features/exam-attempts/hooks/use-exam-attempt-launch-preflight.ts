"use client";

import { useState } from "react";
import { useConfirmedExamAttemptDiscard } from "./use-confirmed-exam-attempt-discard";
import { useActiveExamAttempt } from "@/features/exam-attempts/context/active-exam-attempt-context";
import { getLaunchConflictAttempt } from "@/features/exam-attempts/lib/active-exam-attempt-state";
import { isAttemptAtResults } from "@/features/exam-attempts/lib/banner-copy";
import type {
  ActiveExamAttempt,
  ExamAttemptKind,
} from "@/lib/ucat/exam-attempt/types";

export function useExamAttemptLaunchPreflight({
  kind,
  resourceId,
  studyPlanTaskId,
  onLaunch,
}: {
  kind: ExamAttemptKind;
  resourceId: string;
  studyPlanTaskId?: string | null;
  onLaunch: (canNavigate?: () => boolean) => void | Promise<void>;
}) {
  const { active, clearLocal } = useActiveExamAttempt();
  const [conflictActive, setConflictActive] =
    useState<ActiveExamAttempt | null>(null);
  const discard = useConfirmedExamAttemptDiscard({
    target: conflictActive,
    onConfirmed: async (canNavigate) => {
      await onLaunch(canNavigate);
      setConflictActive(null);
    },
  });

  function requestLaunch() {
    const conflict = getLaunchConflictAttempt(
      active,
      kind,
      resourceId,
      studyPlanTaskId,
    );
    if (!conflict && active && isAttemptAtResults(active)) {
      // Finished attempts can linger client-side after timeout catch-up.
      clearLocal();
    }
    if (conflict) {
      setConflictActive(conflict);
      return;
    }
    void onLaunch();
  }

  return {
    conflictActive,
    isDiscarding: discard.pending,
    discardError: discard.error,
    requestLaunch,
    discardConflictAndLaunch: discard.confirm,
    cancelConflict: () => {
      if (!discard.pending) setConflictActive(null);
    },
  };
}
