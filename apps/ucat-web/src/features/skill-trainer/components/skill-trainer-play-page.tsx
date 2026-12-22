"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { captureException } from "@sentry/nextjs";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import {
  CalculatorMathsTrainer,
  FindConceptTrainer,
  FindWordTrainer,
  MentalMathsTrainer,
  NumpadTrainer,
  QuickSyllogismTrainer,
  Skeleton,
} from "@altitutor/ui";
import { Button } from "@/components/ui/button";
import { trainerKeyToSlug } from "@altitutor/shared";
import {
  extractSkillTrainerPlainText,
  findFindWordKeywordOccurrences,
} from "@altitutor/shared";
import type { UcatSkillTrainerKey } from "@altitutor/shared";
import { RichContentBlock } from "@/features/question-engine/components/rich-content-block";
import { useSidebarOverride } from "@/features/layout/context/sidebar-override-context";
import {
  skillTrainerApi,
  SkillTrainerAttemptUnavailableError,
} from "@/features/skill-trainer/api/skill-trainer-api";
import type {
  SkillTrainerAttemptState,
  SubmitActionPayload,
} from "@/features/skill-trainer/types/attempt";
import {
  asCalculatorMathsContent,
  asCalculatorMathsPrompt,
  asFindConceptContent,
  asFindWordContent,
  asMentalMathsContent,
  asMentalMathsPrompt,
  asNumpadSpeedContent,
  asQuickSyllogismContent,
  asQuickSyllogismPrompt,
} from "@/features/skill-trainer/lib/content-guards";
import { LiveConceptTrainer } from "@/features/skill-trainer/components/live-concept-trainer";
import { useLeaveGuard } from "@/features/skill-trainer/hooks/use-leave-guard";
import { createCalculatorEngine } from "@/features/skill-trainer/lib/calculator-engine";
import { applyNumpadKey } from "@/features/skill-trainer/lib/numpad-input";
import { SkillTrainerScoreBar } from "@/features/skill-trainer/components/skill-trainer-score-bar";
import {
  expireLocalSkillTrainerSession,
  submitLocalSkillTrainerAction,
} from "@/features/skill-trainer/lib/local-session";
import { ScoreBarFeedback } from "@/features/skill-trainer/components/score-bar-feedback";
import { useStudyPlanCompanion } from "@/features/study-plan/context/study-plan-companion-context";

function SkillTrainerThemedRichContent({
  json,
  plainText,
  className,
}: {
  json?: Record<string, unknown> | null;
  plainText: string;
  className?: string;
}) {
  return (
    <RichContentBlock
      json={json}
      plainText={plainText}
      className={className}
      textTone="theme"
    />
  );
}

function getAttemptRemainingSeconds(state: SkillTrainerAttemptState): number {
  const endsAtMs = Date.parse(state.attempt.ends_at);
  if (Number.isNaN(endsAtMs)) return state.remainingSeconds;
  return Math.max(0, Math.ceil((endsAtMs - Date.now()) / 1000));
}

function useAttemptTimer(
  state: SkillTrainerAttemptState | null,
  onExpire: () => void,
) {
  const [remaining, setRemaining] = useState(state?.remainingSeconds ?? 0);
  const expiredRef = useRef(false);

  useEffect(() => {
    if (!state) return;
    expiredRef.current = false;
    setRemaining(
      state.isCompleted
        ? state.remainingSeconds
        : getAttemptRemainingSeconds(state),
    );
    if (state.isCompleted) {
      expiredRef.current = true;
      return;
    }

    const interval = window.setInterval(() => {
      const next = getAttemptRemainingSeconds(state);
      setRemaining(next);
      if (next === 0 && !expiredRef.current) {
        expiredRef.current = true;
        onExpire();
      }
    }, 1000);

    return () => window.clearInterval(interval);
  }, [state, onExpire]);

  return remaining;
}

type ActionFeedback = "correct" | "incorrect";
type FeedbackOrigin = { id: number; x: number; y: number };
type FeedbackOriginInput = { x: number; y: number };

function useActionFeedback() {
  const [feedback, setFeedback] = useState<ActionFeedback | null>(null);
  const [feedbackOrigin, setFeedbackOrigin] = useState<FeedbackOrigin | null>(
    null,
  );
  const [scoreDelta, setScoreDelta] = useState<{
    id: number;
    value: number;
  } | null>(null);
  const clearFeedbackTimeoutRef = useRef<number | null>(null);
  const clearScoreDeltaTimeoutRef = useRef<number | null>(null);
  const feedbackOriginIdRef = useRef(0);
  const scoreDeltaIdRef = useRef(0);

  const showFeedback = useCallback(
    (
      nextFeedback: ActionFeedback,
      origin?: { x: number; y: number } | null,
    ) => {
      if (clearFeedbackTimeoutRef.current != null) {
        window.clearTimeout(clearFeedbackTimeoutRef.current);
      }
      feedbackOriginIdRef.current += 1;
      setFeedback(nextFeedback);
      setFeedbackOrigin({
        id: feedbackOriginIdRef.current,
        x: origin?.x ?? Math.round(window.innerWidth / 2),
        y: origin?.y ?? Math.round(window.innerHeight * 0.42),
      });
      clearFeedbackTimeoutRef.current = window.setTimeout(() => {
        setFeedback(null);
        setFeedbackOrigin(null);
        clearFeedbackTimeoutRef.current = null;
      }, 600);
    },
    [],
  );

  const showScoreDelta = useCallback((value: number) => {
    if (value === 0) return;
    if (clearScoreDeltaTimeoutRef.current != null) {
      window.clearTimeout(clearScoreDeltaTimeoutRef.current);
    }
    scoreDeltaIdRef.current += 1;
    setScoreDelta({ id: scoreDeltaIdRef.current, value });
    clearScoreDeltaTimeoutRef.current = window.setTimeout(() => {
      setScoreDelta(null);
      clearScoreDeltaTimeoutRef.current = null;
    }, 900);
  }, []);

  const trackResult = useCallback(
    (
      state: SkillTrainerAttemptState,
      prev: SkillTrainerAttemptState,
      fallbackKind?: ActionFeedback | null,
      origin?: { x: number; y: number } | null,
    ) => {
      const delta = state.attempt.score - prev.attempt.score;
      if (delta !== 0) {
        showScoreDelta(delta);
        if (!fallbackKind) {
          showFeedback(delta > 0 ? "correct" : "incorrect", origin);
        }
      } else if (fallbackKind) {
        showFeedback(fallbackKind, origin);
      }
    },
    [showFeedback, showScoreDelta],
  );

  useEffect(() => {
    return () => {
      if (clearFeedbackTimeoutRef.current != null) {
        window.clearTimeout(clearFeedbackTimeoutRef.current);
      }
      if (clearScoreDeltaTimeoutRef.current != null) {
        window.clearTimeout(clearScoreDeltaTimeoutRef.current);
      }
    };
  }, []);

  return { feedback, feedbackOrigin, scoreDelta, showFeedback, trackResult };
}

function getLocalActionFeedback(
  trainerKey: UcatSkillTrainerKey,
  state: SkillTrainerAttemptState,
  payload: SubmitActionPayload,
): ActionFeedback | null {
  switch (trainerKey) {
    case "find_word": {
      if (payload.type !== "place_word") return null;
      const content = asFindWordContent(state.currentItem?.content);
      const keyword = content?.keywords.find(
        (k) => k.id === payload.keyword_id,
      );
      if (!content || !keyword) return "incorrect";
      const plain = extractSkillTrainerPlainText(content.passage, {
        blockSeparator: "\n",
      });
      const validTarget = findFindWordKeywordOccurrences(plain, keyword).some(
        (occurrence) =>
          payload.character_index >= occurrence.start &&
          payload.character_index < occurrence.end,
      );
      return validTarget ? "correct" : "incorrect";
    }
    case "find_concept": {
      const content = asFindConceptContent(state.currentItem?.content);
      if (!content) return null;
      const foundIndexes =
        state.attempt.progress?.type === "find_concept"
          ? state.attempt.progress.found_occurrence_indexes
          : [];
      if (payload.type === "click_occurrence") {
        const valid =
          payload.occurrence_index >= 0 &&
          payload.occurrence_index < (content.occurrences ?? []).length &&
          !foundIndexes.includes(payload.occurrence_index);
        return valid ? "correct" : "incorrect";
      }
      if (payload.type === "skip_concept") {
        return "incorrect";
      }
      return null;
    }
    case "quick_syllogism": {
      if (payload.type !== "syllogism_answer") return null;
      const content = asQuickSyllogismContent(state.currentItem?.content);
      if (!content) return null;
      return payload.answer === content.answer ? "correct" : "incorrect";
    }
    case "mental_maths": {
      if (payload.type !== "numeric_answer") return null;
      const content = asMentalMathsContent(state.currentItem?.content);
      if (!content) return null;
      return Math.abs(payload.answer - content.answer) < 0.001
        ? "correct"
        : "incorrect";
    }
    case "numpad_speed": {
      if (payload.type !== "numpad_sequence") return null;
      const content = asNumpadSpeedContent(state.currentItem?.content);
      if (!content) return null;
      const expected = content.button_sequence.filter((btn) => btn !== "=");
      const submitted = payload.sequence.filter((btn) => btn !== "=");
      const correct =
        submitted.length === expected.length &&
        submitted.every((btn, index) => btn === expected[index]);
      return correct ? "correct" : "incorrect";
    }
    case "calculator_maths": {
      if (payload.type !== "numeric_answer") return null;
      const content = asCalculatorMathsContent(state.currentItem?.content);
      if (!content) return null;
      return Math.abs(payload.answer - content.answer) < 0.001
        ? "correct"
        : "incorrect";
    }
  }
}

function isItemCompletingAction(
  trainerKey: UcatSkillTrainerKey,
  state: SkillTrainerAttemptState,
  payload: SubmitActionPayload,
): boolean {
  switch (trainerKey) {
    case "find_word": {
      if (payload.type !== "place_word") return false;
      const content = asFindWordContent(state.currentItem?.content);
      if (!content) return false;
      const keyword = content.keywords.find((k) => k.id === payload.keyword_id);
      if (!keyword) return false;
      const plain = extractSkillTrainerPlainText(content.passage, {
        blockSeparator: "\n",
      });
      const validTarget = findFindWordKeywordOccurrences(plain, keyword).some(
        (occurrence) =>
          payload.character_index >= occurrence.start &&
          payload.character_index < occurrence.end,
      );
      if (!validTarget) return false;
      const placedIds =
        state.attempt.progress?.type === "find_word"
          ? state.attempt.progress.placed_keyword_ids
          : [];
      const nextPlacedIds = new Set([...placedIds, payload.keyword_id]);
      return nextPlacedIds.size >= content.keywords.length;
    }
    case "find_concept": {
      if (payload.type === "skip_concept") return true;
      if (payload.type !== "click_occurrence") return false;
      const content = asFindConceptContent(state.currentItem?.content);
      if (!content) return false;
      const foundIndexes =
        state.attempt.progress?.type === "find_concept"
          ? state.attempt.progress.found_occurrence_indexes
          : [];
      const occurrences = content.occurrences ?? [];
      const valid =
        payload.occurrence_index >= 0 &&
        payload.occurrence_index < occurrences.length &&
        !foundIndexes.includes(payload.occurrence_index);
      if (!valid) return false;
      return (
        new Set([...foundIndexes, payload.occurrence_index]).size >=
        occurrences.length
      );
    }
    case "quick_syllogism": {
      if (payload.type !== "syllogism_answer") return false;
      return Boolean(asQuickSyllogismContent(state.currentItem?.content));
    }
    case "mental_maths":
      return payload.type === "numeric_answer";
    case "numpad_speed": {
      if (payload.type !== "numpad_sequence") return false;
      const content = asNumpadSpeedContent(state.currentItem?.content);
      if (!content) return false;
      const expected = content.button_sequence.filter((btn) => btn !== "=");
      const submitted = payload.sequence.filter((btn) => btn !== "=");
      return submitted.length > 0 || expected.length === 0;
    }
    case "calculator_maths":
      return payload.type === "numeric_answer";
  }
}

function advanceToPrefetchedItem(
  state: SkillTrainerAttemptState,
): SkillTrainerAttemptState | null {
  if (!state.nextItem) return null;
  return {
    ...state,
    attempt: {
      ...state.attempt,
      current_item_index: state.attempt.current_item_index + 1,
      progress: null,
    },
    currentItem: state.nextItem,
    nextItem: null,
  };
}

export function SkillTrainerPlayPage({
  trainerKey,
  studyPlanTaskId = null,
  embedded = false,
  initialState,
  localItems,
  liveAdapter,
  onComplete,
  onRestart,
}: {
  trainerKey: UcatSkillTrainerKey;
  studyPlanTaskId?: string | null;
  /** In-lesson embed: skip shell chrome and call onComplete when finished. */
  embedded?: boolean;
  initialState?: SkillTrainerAttemptState;
  localItems?: Array<{ id: string; content: Record<string, unknown> }>;
  liveAdapter?: { submit: (action: SubmitActionPayload, version: number) => Promise<SkillTrainerAttemptState & { feedback?: ActionFeedback | null }>; expire: (version: number) => Promise<SkillTrainerAttemptState> };
  onComplete?: (score: number) => void;
  onRestart?: () => void;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const slug = trainerKeyToSlug(trainerKey);
  const effectiveInitialState = initialState ?? null;
  const [state, setState] = useState<SkillTrainerAttemptState | null>(
    effectiveInitialState,
  );
  const [loading, setLoading] = useState(effectiveInitialState == null);
  const [attemptUnavailable, setAttemptUnavailable] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [numericInput, setNumericInput] = useState("");
  const [numpadInput, setNumpadInput] = useState<string[]>([]);
  const [calcEngine] = useState(() => createCalculatorEngine());
  const [calcDisplay, setCalcDisplay] = useState("0");
  const [selectedKeywordId, setSelectedKeywordId] = useState<string | null>(
    null,
  );
  const [draggingKeywordId, setDraggingKeywordId] = useState<string | null>(
    null,
  );
  const [answerFocus, setAnswerFocus] = useState(false);
  const [actionInFlight, setActionInFlight] = useState(false);
  const [optimisticAdvanced, setOptimisticAdvanced] = useState(false);
  const actionInFlightRef = useRef(false);
  const exitInFlightRef = useRef(false);
  const [exitDialogOpen, setExitDialogOpen] = useState(false);
  const [exiting, setExiting] = useState(false);
  const expiryWaitTimeoutRef = useRef<number | null>(null);
  const initialStartPromiseRef =
    useRef<Promise<SkillTrainerAttemptState> | null>(null);
  const attemptUnavailableRef = useRef(false);
  const stateRef = useRef<SkillTrainerAttemptState | null>(
    effectiveInitialState,
  );
  const completionNotifiedRef = useRef<string | null>(null);
  const numpadInputRef = useRef<string[]>([]);
  const lastInteractionPointRef = useRef<{ x: number; y: number } | null>(null);
  const sidebarOverride = useSidebarOverride();
  const { reportActivityCompletion, setActivityComplete } =
    useStudyPlanCompanion();
  const { feedback, feedbackOrigin, scoreDelta, showFeedback, trackResult } =
    useActionFeedback();
  const localItemsById = useMemo(
    () => new Map((localItems ?? []).map((item) => [item.id, item])),
    [localItems],
  );
  const localMode = initialState != null;
  const inProgress = Boolean(state && !state.isCompleted && !embedded);
  const { discardActiveAttempt } = useLeaveGuard(
    inProgress,
    state?.attempt.id,
  );

  const applyState = useCallback((next: SkillTrainerAttemptState | null) => {
    if (next && attemptUnavailableRef.current) return;
    stateRef.current = next;
    setState(next);
  }, []);

  const handleAttemptLoadFailure = useCallback(
    (error: unknown) => {
      if (error instanceof SkillTrainerAttemptUnavailableError) {
        attemptUnavailableRef.current = true;
        applyState(null);
        setAttemptUnavailable(true);
        setRefreshFailed(false);
        setActionError(error.message);
        return;
      }
      captureException(error);
      if (attemptUnavailableRef.current) return;
      setRefreshFailed(true);
      setActionError(
        error instanceof Error ? error.message : "Failed to load attempt",
      );
    },
    [applyState],
  );

  useEffect(() => {
    if (embedded) return;
    setActivityComplete(Boolean(state?.isCompleted));
    return () => setActivityComplete(false);
  }, [embedded, setActivityComplete, state?.isCompleted]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const rememberInteractionPoint = useCallback(
    (event: { clientX: number; clientY: number }) => {
      if (event.clientX === 0 && event.clientY === 0) return;
      lastInteractionPointRef.current = {
        x: Math.round(event.clientX),
        y: Math.round(event.clientY),
      };
    },
    [],
  );

  const refresh = useCallback(async () => {
    if (attemptUnavailableRef.current) return null;
    if (localMode) {
      if (initialState) {
        setState((current) => {
          const next = current ?? initialState;
          stateRef.current = next;
          return next;
        });
      }
      return initialState;
    }
    const currentAttemptId = stateRef.current?.attempt.id;
    let next: SkillTrainerAttemptState;
    if (currentAttemptId) {
      next = await skillTrainerApi.getAttempt(currentAttemptId);
    } else {
      initialStartPromiseRef.current ??= skillTrainerApi.startAttempt(
        trainerKey,
        studyPlanTaskId,
      );
      try {
        next = await initialStartPromiseRef.current;
      } catch (error) {
        initialStartPromiseRef.current = null;
        throw error;
      }
    }
    applyState(next);
    return next;
  }, [applyState, initialState, localMode, studyPlanTaskId, trainerKey]);

  useEffect(() => {
    void (async () => {
      try {
        await refresh();
      } catch (error) {
        setActionError(
          error instanceof Error ? error.message : "Could not start trainer",
        );
      } finally {
        setLoading(false);
      }
    })();
  }, [refresh]);

  const onExpire = useCallback(() => {
    if (liveAdapter) {
      const finish = () => {
        if (actionInFlightRef.current) { expiryWaitTimeoutRef.current = window.setTimeout(finish, 100); return; }
        const current = stateRef.current;
        if (current && !current.isCompleted) void liveAdapter.expire(current.attempt.version).then(applyState).catch(() => setActionError("Could not save trainer completion. Rejoin to try again."));
      };
      finish();
      return;
    }
    if (localMode) {
      setState((current) => {
        const next =
          current && !current.isCompleted
            ? expireLocalSkillTrainerSession(current)
            : current;
        stateRef.current = next;
        return next;
      });
      return;
    }
    const refreshWhenActionSettles = () => {
      if (actionInFlightRef.current) {
        expiryWaitTimeoutRef.current = window.setTimeout(
          refreshWhenActionSettles,
          100,
        );
        return;
      }
      expiryWaitTimeoutRef.current = null;
      void refresh().catch(handleAttemptLoadFailure);
    };
    refreshWhenActionSettles();
  }, [applyState, handleAttemptLoadFailure, liveAdapter, localMode, refresh]);

  useEffect(() => {
    return () => {
      if (expiryWaitTimeoutRef.current != null) {
        window.clearTimeout(expiryWaitTimeoutRef.current);
      }
    };
  }, []);

  const remaining = useAttemptTimer(state, onExpire);

  const resetActionInputs = useCallback(
    (options: { keepSelectedKeyword?: boolean } = {}) => {
      setNumericInput("");
      setNumpadInput([]);
      numpadInputRef.current = [];
      if (!options.keepSelectedKeyword) {
        setSelectedKeywordId(null);
      }
      calcEngine.reset();
      setCalcDisplay("0");
    },
    [calcEngine],
  );

  const submit = useCallback(
    async (payload: SubmitActionPayload, origin?: FeedbackOriginInput) => {
      const currentState = stateRef.current;
      if (
        !currentState ||
        currentState.isCompleted ||
        actionInFlightRef.current ||
        exitInFlightRef.current
      )
        return;
      actionInFlightRef.current = true;
      setActionInFlight(true);
      setOptimisticAdvanced(false);
      setActionError(null);
      const prev = currentState;
      const localFeedback = liveAdapter ? null : getLocalActionFeedback(
        trainerKey,
        currentState,
        payload,
      );
      const keepSelectedKeyword =
        trainerKey === "find_word" &&
        payload.type === "place_word" &&
        localFeedback === "incorrect";
      const actionOrigin = origin ?? lastInteractionPointRef.current;
      resetActionInputs({ keepSelectedKeyword });
      if (localFeedback) {
        showFeedback(localFeedback, actionOrigin);
      }
      const optimisticProgressNext =
        !localMode && localFeedback === "correct"
          ? (() => {
              if (trainerKey === "find_word" && payload.type === "place_word") {
                const placed =
                  currentState.attempt.progress?.type === "find_word"
                    ? currentState.attempt.progress.placed_keyword_ids
                    : [];
                return {
                  ...currentState,
                  attempt: {
                    ...currentState.attempt,
                    progress: {
                      type: "find_word" as const,
                      placed_keyword_ids: [
                        ...new Set([...placed, payload.keyword_id]),
                      ],
                    },
                  },
                };
              }
              if (
                trainerKey !== "find_concept" ||
                payload.type !== "click_occurrence"
              ) {
                return null;
              }
              const found =
                currentState.attempt.progress?.type === "find_concept"
                  ? currentState.attempt.progress.found_occurrence_indexes
                  : [];
              return {
                ...currentState,
                attempt: {
                  ...currentState.attempt,
                  progress: {
                    type: "find_concept" as const,
                    found_occurrence_indexes: [
                      ...new Set([...found, payload.occurrence_index]),
                    ],
                  },
                },
              };
            })()
          : null;
      const optimisticNext =
        !localMode &&
        isItemCompletingAction(trainerKey, currentState, payload) &&
        currentState.nextItem
          ? advanceToPrefetchedItem(currentState)
          : null;
      if (optimisticNext) {
        applyState(optimisticNext);
        setOptimisticAdvanced(true);
      } else if (optimisticProgressNext) {
        applyState(optimisticProgressNext);
      }
      try {
        if (localMode) {
          const next = liveAdapter ? await liveAdapter.submit(payload, prev.attempt.version) : submitLocalSkillTrainerAction(
            prev,
            trainerKey,
            payload,
            localItemsById,
            { completeOnQueueEnd: false },
          );
          const liveFeedback = "feedback" in next && (next.feedback === "correct" || next.feedback === "incorrect") ? next.feedback : null;
          const resultFeedback = liveAdapter ? liveFeedback : localFeedback;
          if (liveAdapter && resultFeedback) showFeedback(resultFeedback, actionOrigin);
          trackResult(next, prev, resultFeedback, actionOrigin);
          applyState(next);
          return;
        }
        const attemptId = currentState.attempt.id;
        const next = await skillTrainerApi.submitAction(
          attemptId,
          payload,
          prev.attempt.version,
        );
        if (attemptUnavailableRef.current) return;
        trackResult(next, prev, localFeedback, actionOrigin);
        applyState(next);
        if (next.isCompleted) return;
      } catch (err) {
        if (attemptUnavailableRef.current) {
          if (
            !(err instanceof SkillTrainerAttemptUnavailableError) &&
            !(err as { stale?: boolean } | null)?.stale
          )
            captureException(err);
          return;
        }
        if (err instanceof SkillTrainerAttemptUnavailableError) {
          handleAttemptLoadFailure(err);
          return;
        }
        if ((err as { stale?: boolean }).stale) {
          try {
            const canonical = await skillTrainerApi.getAttempt(
              currentState.attempt.id,
            );
            if (attemptUnavailableRef.current) return;
            applyState(canonical);
            setActionError(
              "This attempt changed in another tab. Your latest state has been restored.",
            );
          } catch (error) {
            if (!(error instanceof SkillTrainerAttemptUnavailableError))
              applyState(prev);
            handleAttemptLoadFailure(error);
          }
          return;
        }
        if (optimisticNext || optimisticProgressNext) {
          applyState(prev);
        }
        setActionError(err instanceof Error ? err.message : "Action failed");
      } finally {
        actionInFlightRef.current = false;
        setActionInFlight(false);
        setOptimisticAdvanced(false);
      }
    },
    [
      applyState,
      handleAttemptLoadFailure,
      localItemsById,
      liveAdapter,
      localMode,
      resetActionInputs,
      showFeedback,
      trackResult,
      trainerKey,
    ],
  );

  const handleCalcKey = useCallback(
    (key: string) => {
      const next = calcEngine.pressKey(key);
      setCalcDisplay(next.display);
    },
    [calcEngine],
  );

  const currentItemId = state?.currentItem?.id;
  const findWordContent = asFindWordContent(state?.currentItem?.content);
  const findConceptContent = asFindConceptContent(state?.currentItem?.content);
  const syllogismContent = liveAdapter ? asQuickSyllogismPrompt(state?.currentItem?.content) : asQuickSyllogismContent(state?.currentItem?.content);
  const mentalMathsContent = liveAdapter ? asMentalMathsPrompt(state?.currentItem?.content) : asMentalMathsContent(state?.currentItem?.content);
  const numpadContent = asNumpadSpeedContent(state?.currentItem?.content);
  const calculatorMathsContent = liveAdapter ? asCalculatorMathsPrompt(state?.currentItem?.content) : asCalculatorMathsContent(state?.currentItem?.content);
  const completedAttemptId = state?.isCompleted ? state.attempt.id : null;
  const hasRenderableContent =
    (trainerKey === "find_word" && Boolean(findWordContent)) ||
    (trainerKey === "find_concept" && Boolean(findConceptContent)) ||
    (trainerKey === "quick_syllogism" && Boolean(syllogismContent)) ||
    (trainerKey === "mental_maths" && Boolean(mentalMathsContent)) ||
    (trainerKey === "numpad_speed" && Boolean(numpadContent)) ||
    (trainerKey === "calculator_maths" && Boolean(calculatorMathsContent));

  useEffect(() => {
    numpadInputRef.current = numpadInput;
  }, [numpadInput]);

  useEffect(() => {
    if (!sidebarOverride || embedded) return;
    const playing = !state?.isCompleted;
    if (playing) {
      sidebarOverride.setCollapsedOverride(true);
      sidebarOverride.setHideTopBar(true);
    } else {
      sidebarOverride.setCollapsedOverride(null);
      sidebarOverride.setHideTopBar(false);
    }
    return () => {
      sidebarOverride.setCollapsedOverride(null);
      sidebarOverride.setHideTopBar(false);
    };
  }, [sidebarOverride, state?.isCompleted, embedded]);

  useEffect(() => {
    if (completedAttemptId) {
      if (completionNotifiedRef.current === completedAttemptId) return;
      completionNotifiedRef.current = completedAttemptId;
      if (!embedded) {
        reportActivityCompletion({
          title: "Skill trainer complete",
          detail: `${state?.attempt.score ?? 0} points scored`,
        });
      }
      if (!localMode) {
        void queryClient.invalidateQueries({ queryKey: ["ucat-study-plan"] });
        void queryClient.invalidateQueries({
          queryKey: ["skill-trainers", "leaderboard", trainerKey],
        });
      }
      if (embedded || localMode) {
        onComplete?.(state?.attempt.score ?? 0);
      } else {
        router.replace(`/skill-trainer/${slug}/results/${completedAttemptId}`);
      }
    }
  }, [
    completedAttemptId,
    embedded,
    localMode,
    onComplete,
    queryClient,
    reportActivityCompletion,
    router,
    slug,
    state?.attempt.score,
    trainerKey,
  ]);

  useEffect(() => {
    setAnswerFocus(trainerKey === "calculator_maths");
    setNumericInput("");
    setNumpadInput([]);
    numpadInputRef.current = [];
    setSelectedKeywordId(null);
    calcEngine.reset();
    setCalcDisplay("0");
  }, [currentItemId, calcEngine, trainerKey]);

  const submitNumpadSequenceFromOrigin = useCallback(
    (origin?: FeedbackOriginInput) => {
      void submit(
        { type: "numpad_sequence", sequence: [...numpadInputRef.current] },
        origin,
      );
    },
    [submit],
  );

  const appendNumpadKey = useCallback((key: string) => {
    setNumpadInput((prev) => {
      const next = applyNumpadKey(prev, key);
      numpadInputRef.current = next;
      return next;
    });
  }, []);

  const handleExit = useCallback(async () => {
    if (exitInFlightRef.current) return;
    exitInFlightRef.current = true;
    setExitDialogOpen(false);
    setExiting(true);
    setActionError(null);
    try {
      if (await discardActiveAttempt()) {
        // Navigation may be delayed or the page retained; stop using the discarded run now.
        attemptUnavailableRef.current = true;
        applyState(null);
        setAttemptUnavailable(true);
        setActionError(
          "This run is no longer available. Return to the trainer to start a new run.",
        );
        router.push(`/skill-trainer/${slug}`);
      }
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : "Failed to discard attempt",
      );
    } finally {
      exitInFlightRef.current = false;
      setExiting(false);
    }
  }, [applyState, discardActiveAttempt, router, slug]);

  if (loading) {
    return (
      <div
        className="space-y-4"
        aria-busy="true"
        aria-label="Loading skill trainer"
      >
        <Skeleton className="h-8 w-52" />
        <Skeleton className="h-[30rem] w-full rounded-xl" />
      </div>
    );
  }
  if (!state) {
    return (
      <div className="space-y-4">
        <p role="alert" className="text-sm text-destructive">
          {actionError ?? "Could not start skill trainer."}
        </p>
        {attemptUnavailable ? (
          <Button onClick={() => router.push(`/skill-trainer/${slug}`)}>
            Return to trainer
          </Button>
        ) : null}
      </div>
    );
  }

  if (state.isCompleted) {
    if (embedded) {
      return (
        <div className="flex min-h-[488px] flex-col gap-4">
          <SkillTrainerScoreBar
            remaining={0}
            score={state.attempt.score}
            streak={state.attempt.streak_count}
            streakEnabled={state.attempt.config_snapshot.streak_enabled}
            scoreDelta={null}
          />
          <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
            <div className="space-y-2">
              <p className="text-xl font-semibold">Skill trainer complete</p>
              <p className="text-4xl font-bold tabular-nums">
                {state.attempt.score}
              </p>
              <p className="text-sm text-muted-foreground">Final score</p>
            </div>
            {onRestart ? (
              <Button type="button" className="gap-2" onClick={onRestart}>
                <RotateCcw className="h-4 w-4" aria-hidden />
                Restart
              </Button>
            ) : null}
          </div>
        </div>
      );
    }
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading results">
        <Skeleton className="h-32 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  const score = state.attempt.score;
  const streak = state.attempt.streak_count;
  const leavingRun = exitDialogOpen || exiting;
  const disabled = leavingRun || (actionInFlight && !optimisticAdvanced);

  return (
    <>
      <ScoreBarFeedback feedback={feedback} origin={feedbackOrigin} />
      <div
        className="space-y-4"
        onPointerDownCapture={rememberInteractionPoint}
        onDropCapture={rememberInteractionPoint}
      >
        <div id="tour-skill-trainer-score">
          <SkillTrainerScoreBar
            remaining={remaining}
            score={score}
            streak={streak}
            streakEnabled={state.attempt.config_snapshot.streak_enabled}
            scoreDelta={scoreDelta}
            exitConfirmation={
              embedded
                ? undefined
                : {
                    open: exitDialogOpen,
                    pending: exiting,
                    onOpenChange: setExitDialogOpen,
                    onConfirm: () => void handleExit(),
                  }
            }
          />
        </div>

        {actionError ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">
              {actionError}
            </p>
            {refreshFailed ? (
              <Button
                onClick={() => {
                  setRefreshFailed(false);
                  setActionError(null);
                  void refresh().catch(handleAttemptLoadFailure);
                }}
              >
                Retry loading run
              </Button>
            ) : null}
          </div>
        ) : null}

        {!hasRenderableContent ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
            This trainer item could not be loaded. Exit and start a new trainer
            run.
          </div>
        ) : null}

        <div id="tour-skill-trainer-workspace" inert={exiting}>
          {trainerKey === "find_word" && findWordContent ? (
            <FindWordTrainer
              content={findWordContent}
              shuffleKey={currentItemId ?? undefined}
              placedIds={
                state.attempt.progress?.type === "find_word"
                  ? state.attempt.progress.placed_keyword_ids
                  : []
              }
              selectedKeywordId={selectedKeywordId}
              draggingKeywordId={draggingKeywordId}
              onSelectKeyword={setSelectedKeywordId}
              onDragKeyword={setDraggingKeywordId}
              disabled={leavingRun}
              onPlace={(keywordId, characterIndex) =>
                void submit({
                  type: "place_word",
                  keyword_id: keywordId,
                  character_index: characterIndex,
                })
              }
            />
          ) : null}

          {trainerKey === "find_concept" && findConceptContent && liveAdapter ? (
            <LiveConceptTrainer content={findConceptContent} disabled={disabled} onSelect={(index) => void submit({ type: "click_passage", character_index: index })} onSkip={() => void submit({ type: "skip_concept" })} />
          ) : null}
          {trainerKey === "find_concept" && findConceptContent && !liveAdapter ? (
            <FindConceptTrainer
              content={findConceptContent}
              foundIndexes={
                state.attempt.progress?.type === "find_concept"
                  ? state.attempt.progress.found_occurrence_indexes
                  : []
              }
              disabled={disabled}
              onClickOccurrence={(index) =>
                void submit({
                  type: "click_occurrence",
                  occurrence_index: index,
                })
              }
              onSkip={() => void submit({ type: "skip_concept" })}
            />
          ) : null}

          {trainerKey === "quick_syllogism" && syllogismContent ? (
            <QuickSyllogismTrainer
              content={syllogismContent}
              disabled={disabled}
              onAnswer={(answer) =>
                void submit({ type: "syllogism_answer", answer })
              }
            />
          ) : null}

          {trainerKey === "mental_maths" && mentalMathsContent ? (
            <MentalMathsTrainer
              content={mentalMathsContent}
              value={numericInput}
              inputKey={currentItemId ?? "mental"}
              onChange={setNumericInput}
              disabled={disabled}
              onSubmit={(origin) => {
                const n = Number(numericInput);
                if (Number.isNaN(n) || numericInput.trim() === "") return;
                void submit({ type: "numeric_answer", answer: n }, origin);
              }}
            />
          ) : null}

          {trainerKey === "numpad_speed" && numpadContent ? (
            <NumpadTrainer
              content={numpadContent}
              sequence={numpadInput}
              onCalcKey={(key) => {
                if (key === "=") {
                  submitNumpadSequenceFromOrigin();
                  return;
                }
                if (key === "ON/C") {
                  appendNumpadKey(key);
                  return;
                }
                appendNumpadKey(key);
              }}
              onRemoveKey={(index) => {
                setNumpadInput((prev) => {
                  const next = prev.filter((_, i) => i !== index);
                  numpadInputRef.current = next;
                  return next;
                });
              }}
              onSubmit={submitNumpadSequenceFromOrigin}
              disabled={disabled}
            />
          ) : null}

          {trainerKey === "calculator_maths" && calculatorMathsContent ? (
            <CalculatorMathsTrainer
              content={calculatorMathsContent}
              value={numericInput}
              calcDisplay={calcDisplay}
              answerFocused={answerFocus}
              onAnswerFocus={() => setAnswerFocus(true)}
              onCalcFocus={() => setAnswerFocus(false)}
              onChange={setNumericInput}
              onCalcKey={handleCalcKey}
              disabled={disabled}
              onSubmit={(origin) => {
                const n = Number(numericInput);
                if (Number.isNaN(n) || numericInput.trim() === "") return;
                void submit({ type: "numeric_answer", answer: n }, origin);
              }}
              RichContent={SkillTrainerThemedRichContent}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}
