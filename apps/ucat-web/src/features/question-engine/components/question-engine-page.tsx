"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { captureException } from "@sentry/nextjs";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Calculator,
  Flag,
  Loader2,
  LogOut,
  Navigation,
  Search,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Skeleton,
  UcatExamActionButton,
  UcatExamShell,
  useToast,
} from "@altitutor/ui";
import { UCAT_COLORS } from "@altitutor/ui/components/ucat/ucat-theme";
import { useQuestionEngineData } from "@/features/question-engine/hooks/use-question-engine-data";
import {
  useQuestionEngineState,
  type OnNeedMoreStems,
} from "@/features/question-engine/hooks/use-question-engine-state";
import { useSettlePracticeSession } from "@/features/practice/hooks/use-settle-practice-session";
import {
  clearPracticeSession,
  getPracticeSession,
  rememberPracticeCompletion,
  type PracticeCompletionSnapshot,
} from "@/features/practice/lib/session-storage";
import {
  PRACTICE_SESSION_ENDED_MESSAGE,
  PracticeSessionEndedError,
} from "@/lib/ucat/practice-sessions/practice-session-ended";
import { useUcatLag } from "@/features/question-engine/context/ucat-lag-context";
import { useExamAttemptExitSync } from "@/features/exam-attempts/context/exam-attempt-exit-sync-context";
import { useStudyPlanCompanion } from "@/features/study-plan/context/study-plan-companion-context";
import { useUcatCalculator } from "@/features/question-engine/hooks/use-ucat-calculator";
import {
  ConfirmFinishPracticeDialog,
  EndedPracticeDialog,
  ConfirmNextStemDialog,
  ConfirmSubmitDialog,
} from "@/features/question-engine/components/confirm-practice-transition-dialog";
import {
  EndReviewDialog,
  SubmitSetDialog,
} from "@/features/question-engine/components/end-review-dialog";
import { EngineIntroDialog } from "@/features/question-engine/components/engine-intro-dialog";
import { InstructionsContent } from "@/features/question-engine/components/instructions-content";
import { NavigatorPanel } from "@/features/question-engine/components/navigator-panel";
import { QuestionContent } from "@/features/question-engine/components/question-content";
import { computeMarkingResult } from "@/features/question-engine/lib/marking";
import { navigateToAttemptResults } from "@/features/question-engine/lib/attempt-results-navigation";
import { buildPersistedQuestionResponse } from "@/features/question-engine/lib/response-state";
import { NoFlaggedDialog } from "@/features/question-engine/components/no-flagged-dialog";
import { ReviewInstructionsDialog } from "@/features/question-engine/components/review-instructions-dialog";
import { TimeExpiredDialog } from "@/features/question-engine/components/time-expired-dialog";
import { getIncompleteCount } from "@/features/question-engine/lib/review";
import {
  advanceAfterInstructionsTimeExpired,
  advanceMockAfterTimeExpired,
  beginQuestionsFromReadyDialog,
  formatTimeRemaining,
  getCurrentMockSegment,
  getCurrentSegmentTimeLimitSeconds,
  getNextMockSegment,
  getNextMockSegmentAfterExpiry,
  getNextSetSegmentFromReview,
  getRemainingSeconds,
} from "@/features/question-engine/lib/timing";
import { getTimedSegmentKey } from "@/features/question-engine/lib/timed-segment-key";
import type {
  PlacementSnapshot,
  QuestionEngineMode,
  QuestionEngineQuestion,
  QuestionEngineState,
  QuestionStemWithQuestions,
} from "@/features/question-engine/model/types";
import {
  mapQuestionStemsToItems,
  mapQuestionsToItems,
} from "@/features/question-engine/model/types";
import {
  computeClientStemQuestionTimes,
  computeReconciledStemQuestionTimes,
  getStemBoundaries,
} from "@/features/question-engine/lib/practice";
import {
  EMPTY_CLIENT_PRACTICE_QUESTION_TIMING,
  flushActiveClientPracticeQuestionTiming,
  getClientPracticeQuestionElapsedMilliseconds,
  switchClientPracticeQuestionTiming,
  type ClientPracticeQuestionTiming,
  type PracticeQuestionTimingData,
} from "@/features/question-engine/lib/practice-question-timing";
import {
  ANSWER_OPTION_SHORTCUT_KEYS,
  getAnswerOptionShortcutKey,
  QUESTION_ENGINE_SHORTCUT_MAP,
} from "@/features/question-engine/model/shortcuts";
import { useExamAttemptLifecycle } from "@/features/exam-attempts/hooks/use-exam-attempt-lifecycle";
import { useActiveExamAttempt } from "@/features/exam-attempts/context/active-exam-attempt-context";
import { useExamAttemptLaunchGate } from "@/features/exam-attempts/hooks/use-exam-attempt-launch-gate";
import { ExamAttemptConflictDialog } from "@/features/exam-attempts/components/exam-attempt-conflict-dialog";
import { useQuestionEnginePersistence } from "@/features/question-engine/hooks/use-question-engine-persistence";
import {
  fetchPracticeAttemptDetail,
  practiceAttemptDetailQueryKey,
} from "@/features/progress/hooks/use-practice-attempt-detail";
import {
  fetchSetAttemptDetail,
  setAttemptDetailQueryKey,
} from "@/features/progress/hooks/use-set-attempt-detail";
import {
  fetchMockAttemptDetail,
  mockAttemptDetailQueryKey,
} from "@/features/progress/hooks/use-mock-attempt-detail";
import { useRefreshedContentCache } from "@/features/question-engine/hooks/use-refreshed-content-cache";
import type { QuotaExceededPayload } from "@/features/ucat-access/types/quota";
import type { PracticeReviewTiming } from "@/features/practice/lib/session-storage";
import { cn } from "@/lib/utils";
import { useNextStep } from "nextstepjs";
import { UCAT_QUESTION_ENGINE_TOUR } from "@/features/onboarding/config/tour-steps";

const CalculatorPanel = dynamic(() =>
  import("@/features/question-engine/components/calculator-panel").then(
    (module) => module.CalculatorPanel,
  ),
);
const ResultsQuestionViewer = dynamic(() =>
  import("@/features/question-engine/components/results-question-viewer").then(
    (module) => module.ResultsQuestionViewer,
  ),
);
const ReviewBody = dynamic(() =>
  import("@/features/question-engine/components/review-body").then(
    (module) => module.ReviewBody,
  ),
);
const PlanPicker = dynamic(() =>
  import("@/features/subscription/components/plan-picker/plan-picker").then(
    (module) => module.PlanPicker,
  ),
);
const PlanPickerDialogShell = dynamic(() =>
  import(
    "@/features/subscription/components/plan-picker/plan-picker-dialog-shell"
  ).then((module) => module.PlanPickerDialogShell),
);

/**
 * Inline practice: use the embedded lesson/session viewport.
 * viewport (`pt-28` + bottom `p-6` = 8.5rem).
 */
export const PRACTICE_EMBEDDED_VIEWPORT_CLASS =
  "mx-auto h-[calc(100dvh-8.5rem)] max-h-[calc(100dvh-8.5rem)] w-full min-h-0 overflow-hidden";

/** Parent supplies a definite height (practice session layout). */
export const PRACTICE_FILL_PARENT_CLASS =
  "mx-auto h-full min-h-0 w-full overflow-hidden";

export const LEARN_LESSON_EMBEDDED_VIEWPORT_CLASS =
  "mx-auto h-[min(760px,calc(100dvh-8rem))] min-h-[520px] w-full overflow-hidden";

function practiceEngineShellClassName({
  embeddedInLesson,
  fillAvailableHeight,
}: {
  embeddedInLesson: boolean;
  fillAvailableHeight: boolean;
}): string {
  if (embeddedInLesson) return LEARN_LESSON_EMBEDDED_VIEWPORT_CLASS;
  if (fillAvailableHeight) return PRACTICE_FILL_PARENT_CLASS;
  return PRACTICE_EMBEDDED_VIEWPORT_CLASS;
}

function QuestionEngineLoadingContentSkeleton() {
  return (
    <div className="flex h-full min-h-0 flex-col gap-5 overflow-hidden bg-white px-1 py-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Skeleton className="h-6 w-32 bg-slate-200" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-20 bg-slate-200" />
          <Skeleton className="h-8 w-24 bg-slate-200" />
        </div>
      </div>

      <div className="grid min-h-0 flex-1 gap-6 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="min-h-0 space-y-5 overflow-hidden">
          <div className="space-y-3">
            <Skeleton className="h-5 w-11/12 bg-slate-200" />
            <Skeleton className="h-5 w-4/5 bg-slate-200" />
            <Skeleton className="h-5 w-2/3 bg-slate-200" />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <div
                key={index}
                className="flex min-h-14 items-start gap-3 border border-slate-200 bg-white p-3"
              >
                <Skeleton className="h-5 w-5 shrink-0 rounded-full bg-slate-200" />
                <div className="w-full space-y-2">
                  <Skeleton className="h-4 w-full bg-slate-200" />
                  <Skeleton className="h-4 w-3/4 bg-slate-200" />
                </div>
              </div>
            ))}
          </div>

          <Skeleton className="h-32 w-full bg-slate-200" />
        </div>

        <div className="hidden min-h-0 border-l border-slate-200 pl-5 lg:block">
          <div className="space-y-3">
            <Skeleton className="h-5 w-24 bg-slate-200" />
            <div className="grid grid-cols-5 gap-2">
              {Array.from({ length: 15 }).map((_, index) => (
                <Skeleton
                  key={index}
                  className="aspect-square w-full rounded-sm bg-slate-200"
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function QuestionEngineLoadingSkeleton({
  label,
  isPracticeMode,
  embeddedInLesson,
  fillAvailableHeight,
}: {
  label: string;
  isPracticeMode: boolean;
  embeddedInLesson: boolean;
  fillAvailableHeight: boolean;
}) {
  return (
    <div
      className={cn(
        isPracticeMode
          ? practiceEngineShellClassName({
              embeddedInLesson,
              fillAvailableHeight,
            })
          : "h-full min-h-0 w-full overflow-hidden",
      )}
      aria-busy="true"
      aria-live="polite"
      role="status"
    >
      <span className="sr-only">{label}</span>
      <section
        className="relative h-full min-h-0 overflow-hidden bg-white text-black [color-scheme:light] dark:bg-white dark:text-black"
        data-ucat-shell-root="true"
      >
        <div className="flex h-full min-h-0 flex-col bg-white dark:bg-white">
          <header
            className="flex items-center justify-between border-b-2 px-3 pb-1.5 pt-3"
            style={{
              borderColor: UCAT_COLORS.primaryBlue,
              backgroundColor: UCAT_COLORS.primaryBlue,
            }}
          >
            <Skeleton className="h-7 w-52 bg-white/35" />
            <Skeleton className="h-5 w-28 bg-white/30" />
          </header>

          <div
            className="flex min-h-[30px] items-center justify-between border-b px-3"
            style={{
              borderColor: UCAT_COLORS.toolbarBorderBlue,
              backgroundColor: UCAT_COLORS.toolbarBlue,
            }}
          >
            <div className="flex items-center gap-3">
              <Skeleton className="h-4 w-24 bg-white/30" />
              <Skeleton className="h-4 w-28 bg-white/30" />
            </div>
            <Skeleton className="h-4 w-32 bg-white/30" />
          </div>

          <div className="min-h-0 flex-1 bg-white px-4 py-0 sm:px-5">
            <QuestionEngineLoadingContentSkeleton />
          </div>

          <footer
            className="flex shrink-0 items-center justify-between px-3 py-2"
            style={{ backgroundColor: UCAT_COLORS.primaryBlue }}
          >
            <Skeleton className="h-8 w-24 bg-white/30" />
            <div className="flex items-center gap-2">
              <Skeleton className="h-8 w-24 bg-white/30" />
              <Skeleton className="h-8 w-28 bg-white/30" />
            </div>
          </footer>
        </div>
      </section>
    </div>
  );
}

function QuestionEngineFinalizingOverlay({ label }: { label: string }) {
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    overlayRef.current?.focus();
  }, []);

  return (
    <div
      ref={overlayRef}
      tabIndex={-1}
      className="absolute inset-0 z-50 grid cursor-wait place-items-center bg-black/25 p-6 outline-none"
      aria-busy="true"
      aria-live="polite"
      role="status"
    >
      <div className="min-w-64 border-2 border-slate-900 bg-white px-6 py-5 text-center text-black shadow-lg">
        <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-4 border-slate-300 border-t-slate-900" />
        <p className="text-sm font-semibold">{label}</p>
      </div>
    </div>
  );
}

export type PracticeEngineLiveStats = {
  answeredCount: number;
  correctCount: number;
  incorrectCount: number;
  revealAccuracy: boolean;
  totalAnsweredTimeSeconds: number;
  sessionTimeSeconds?: number;
  currentQuestionNumber: number;
  totalQuestionLabel: string;
  timingPhase: "question" | "practiceAnswer";
  stemTimeSeconds: number;
  stemQuestionTimes: Array<{
    questionId: string;
    label: string;
    seconds: number;
  }>;
};

type PracticeQuestionTimingResponse = PracticeQuestionTimingData;

async function fetchPracticeQuestionTiming(
  practiceSessionId: string,
): Promise<PracticeQuestionTimingResponse> {
  const response = await fetch(
    `/api/ucat/practice-sessions/${encodeURIComponent(practiceSessionId)}/question-timing`,
  );
  if (!response.ok) {
    throw new Error("Failed to load practice question timing");
  }
  return response.json() as Promise<PracticeQuestionTimingResponse>;
}

export type QuestionEngineTutorialSnapshot = {
  questionId: string | null;
  questionIndex: number;
  selectedOptionId: string | null;
  placementSnapshot: PlacementSnapshot;
  flagged: boolean;
  showCalculator: boolean;
  showNavigator: boolean;
  calculatorDisplay: string;
};

export type QuestionEngineTutorialControl =
  | "calculator"
  | "flag"
  | "navigator"
  | "previous"
  | "placementChoice";

export function QuestionEnginePage({
  mode,
  sourceId,
  questionStems,
  standaloneQuestions,
  practice = false,
  practiceSessionId,
  practiceAccountId,
  reviewTiming = "afterEachStem",
  onPracticeStatsChange,
  confirmPracticeTransitions = true,
  confirmNextStemTransitions = confirmPracticeTransitions,
  timePerQuestionSeconds = null,
  practiceSessionTimeLimitSeconds = null,
  backHref,
  onBack,
  onPracticeSessionCompleted,
  onNeedMoreStems,
  practiceQuotaReached,
  learningModuleBlockId,
  onLearnProgress,
  disableQuestionAttemptLogging = false,
  embeddedInLesson = false,
  embeddedInteractionActive = true,
  fillAvailableHeight = false,
  onRegisterFinishPracticeDialog,
  tutorialMode = false,
  tutorialCalculatorDraggable = false,
  tutorialSequential = false,
  tutorialLockedQuestionIds = [],
  tutorialLockedPlacementOptionIds = {},
  tutorialCorrectPlacementOptionIds = {},
  tutorialHighlightText,
  tutorialHidePrevious = false,
  tutorialHidePrimaryAction = false,
  tutorialPrimaryActionLabel,
  onTutorialStateChange,
  onTutorialRequestNext,
  onTutorialControl,
  onRegisterTutorialAdvance,
  onTutorialComplete,
  tutorialFinishLabel = "Finish tutorial",
}: {
  mode: QuestionEngineMode;
  sourceId?: string;
  questionStems?: QuestionStemWithQuestions[];
  standaloneQuestions?: QuestionEngineQuestion[];
  /** When true (questions/questionStem mode only): submit after each question/stem, show answer immediately, no final review phase. */
  practice?: boolean;
  /** When provided (practice mode): links question attempts to this session for persistence. */
  practiceSessionId?: string | null;
  practiceAccountId?: string;
  /** Practice sessions only: reveal feedback per stem or after the session boundary. */
  reviewTiming?: PracticeReviewTiming;
  /** Practice session wrapper callback for rendering live stats outside the engine. */
  onPracticeStatsChange?: (stats: PracticeEngineLiveStats | null) => void;
  /** When true (default): show the confirmation popup before submit→answer. */
  confirmPracticeTransitions?: boolean;
  /** Practice review-after-each-stem only: confirm before advancing to the next stem. */
  confirmNextStemTransitions?: boolean;
  /** Questions/questionStem mode only. Seconds per question for timing. Omit or null = untimed. */
  timePerQuestionSeconds?: number | null;
  /** Fixed review-at-end practice only. One deadline for the complete session. */
  practiceSessionTimeLimitSeconds?: number | null;
  /** When provided, show a "Back" link in the toolbar that navigates here (e.g. /practice). */
  backHref?: string;
  /** When provided, used instead of router.back() for Done/Exit. Enables clearing session state before navigating. */
  onBack?: () => void;
  /** Lets the practice page own cleanup and navigation after durable completion. */
  onPracticeSessionCompleted?: (attemptHref: string, sessionId: string) => void;
  /** Unlimited mode: fetch another stem or report why the session cannot continue. */
  onNeedMoreStems?: OnNeedMoreStems;
  /** Unlimited practice: quota was reached while trying to fetch the next stem. */
  practiceQuotaReached?: QuotaExceededPayload | null;
  /** Learn lesson block context. Only question/questionStem modes are supported. */
  learningModuleBlockId?: string;
  /** Called after a learn block is submitted or expires. */
  onLearnProgress?: () => void;
  /** Learn lesson blocks can use the practice UI without persisting question-attempt rows. */
  disableQuestionAttemptLogging?: boolean;
  /** Shorter viewport when practice engine is embedded inside a lesson block card. */
  embeddedInLesson?: boolean;
  /** Only the focused inline engine installs document-level interaction handlers. */
  embeddedInteractionActive?: boolean;
  /**
   * When true, fill the parent height instead of using a viewport calc.
   * Used by practice session where the parent owns the remaining-height layout.
   */
  fillAvailableHeight?: boolean;
  /** Parent can call the registered opener to show the finish-practice confirmation dialog. */
  onRegisterFinishPracticeDialog?: (open: () => void) => void;
  /** Runs the real engine with local tutorial data and no persistence or leave warning. */
  tutorialMode?: boolean;
  /** Keep the calculator movable while a local tutorial is active. */
  tutorialCalculatorDraggable?: boolean;
  /** Advance straight through local tutorial questions instead of showing review. */
  tutorialSequential?: boolean;
  /** Keep already-correct tutorial answers visible and immutable. */
  tutorialLockedQuestionIds?: readonly string[];
  /** Lock individual correct placement rows while the student retries the rest. */
  tutorialLockedPlacementOptionIds?: Record<string, readonly string[]>;
  /** Visually mark correctly assigned placement rows. */
  tutorialCorrectPlacementOptionIds?: Record<string, readonly string[]>;
  /** Emphasise exact plain text referenced by sampler coaching. */
  tutorialHighlightText?: string;
  /** Hide Previous while preserving the normal engine default. */
  tutorialHidePrevious?: boolean;
  /** Let an external feedback card own progression after a correct answer. */
  tutorialHidePrimaryAction?: boolean;
  /** Override the tutorial question action label. */
  tutorialPrimaryActionLabel?: string;
  /** A small read-only snapshot for locally orchestrated tutorial coaching. */
  onTutorialStateChange?: (snapshot: QuestionEngineTutorialSnapshot) => void;
  /** Return false to keep the tutorial on the current question. */
  onTutorialRequestNext?: (snapshot: QuestionEngineTutorialSnapshot) => boolean;
  /** Observe or block sampler-only control interactions. */
  onTutorialControl?: (
    control: QuestionEngineTutorialControl,
    snapshot: QuestionEngineTutorialSnapshot,
  ) => boolean | void;
  /** Registers the sampler's external Next action. */
  onRegisterTutorialAdvance?: (advance: () => void) => void;
  /** Completes a locally orchestrated tutorial segment. The legacy tour handles this when omitted. */
  onTutorialComplete?: () => void;
  /** Label for a locally orchestrated tutorial segment's completion action. */
  tutorialFinishLabel?: string;
}) {
  const { currentTour, currentStep } = useNextStep();
  const invalidLearningMode =
    learningModuleBlockId && mode !== "questions" && mode !== "questionStem";

  const queryClient = useQueryClient();
  const { reportActivityCompletion } = useStudyPlanCompanion();
  const settlePracticeSession = useSettlePracticeSession();
  const { active: activeExamAttempt } = useActiveExamAttempt();
  const completionReportedRef = useRef<string | null>(null);
  const practiceTimingQueryKey = useMemo(
    () => ["ucat", "practice-question-timing", practiceSessionId] as const,
    [practiceSessionId],
  );
  const query = useQuestionEngineData({
    mode,
    setId: mode === "set" ? sourceId : undefined,
    mockId: mode === "mock" ? sourceId : undefined,
  });

  const launchGateKind =
    (mode === "set" || mode === "mock") && sourceId ? mode : null;
  const launchGate = useExamAttemptLaunchGate(launchGateKind, sourceId);

  // Practice-session creation already returns complete stem/question payloads.
  // Re-fetching each stem here added an avoidable loading waterfall.
  const questionStemsForExam = questionStems;

  const exam = useMemo(() => {
    const loadedExam =
      mode === "questionStem"
        ? questionStemsForExam && {
            sourceType: mode,
            sourceId: sourceId ?? "question-stem",
            title: "Question Stems",
            questions: mapQuestionStemsToItems(questionStemsForExam),
            instructionsScreens: [],
            timePerQuestionSeconds: timePerQuestionSeconds ?? null,
            practiceSessionTimeLimitSeconds:
              practiceSessionTimeLimitSeconds ?? null,
          }
        : mode === "questions"
          ? standaloneQuestions && {
              sourceType: mode,
              sourceId: sourceId ?? "questions",
              title: "Questions",
              questions: mapQuestionsToItems(standaloneQuestions),
              instructionsScreens: [],
              timePerQuestionSeconds: timePerQuestionSeconds ?? null,
              practiceSessionTimeLimitSeconds:
                practiceSessionTimeLimitSeconds ?? null,
            }
          : query.data;
    if (
      !loadedExam ||
      (mode !== "set" && mode !== "mock") ||
      activeExamAttempt?.kind !== mode ||
      activeExamAttempt.resourceId !== sourceId ||
      !activeExamAttempt.examTiming
    ) {
      return loadedExam;
    }
    return {
      ...loadedExam,
      setModeTiming:
        activeExamAttempt.examTiming.setModeTiming ?? loadedExam.setModeTiming,
      mockTimingSegments:
        activeExamAttempt.examTiming.mockTimingSegments ??
        loadedExam.mockTimingSegments,
      mockSetSummaries:
        activeExamAttempt.examTiming.mockSetSummaries ??
        loadedExam.mockSetSummaries,
    };
  }, [
    activeExamAttempt,
    mode,
    sourceId,
    questionStemsForExam,
    standaloneQuestions,
    query.data,
    timePerQuestionSeconds,
    practiceSessionTimeLimitSeconds,
  ]);

  const instructionsScreens =
    exam && "instructionsScreens" in exam ? exam.instructionsScreens : [];

  const immediatePracticeReview = practice && reviewTiming === "afterEachStem";
  const isPracticeSession = practice && practiceSessionId != null;
  const isFixedPracticeSession = isPracticeSession && !onNeedMoreStems;

  const reportQuestionEngineCompletion = useCallback(() => {
    if (embeddedInLesson || tutorialMode) return;
    const completionKey = `${mode}:${practiceSessionId ?? exam?.sourceId ?? sourceId ?? "activity"}`;
    if (completionReportedRef.current === completionKey) return;
    completionReportedRef.current = completionKey;
    const title =
      practice && practiceSessionId
        ? "Practice session complete"
        : mode === "mock" || exam?.sourceType === "mock"
          ? "Mock complete"
          : mode === "set" || exam?.sourceType === "set"
            ? "Set complete"
            : "Practice complete";
    reportActivityCompletion({
      title,
      detail: "Your results are ready.",
    });
  }, [
    embeddedInLesson,
    exam?.sourceId,
    exam?.sourceType,
    mode,
    practice,
    practiceSessionId,
    reportActivityCompletion,
    sourceId,
    tutorialMode,
  ]);

  const {
    state,
    setState,
    currentQuestion,
    questions,
    isLastQuestion,
    isLastQuestionOfCurrentUnit,
    isPracticeMode,
    effectiveCurrentIndex,
    reviewFilterIndices,
    reviewListRows,
    goNext,
    goPrevious,
    setQuestionByIndex,
    toggleFlagCurrent,
    toggleFlagById,
    setAnswer,
    goToReviewScreen,
    startReviewFilter,
    goToReviewQuestionByGlobalIndex,
    setPlacementSnapshot,
  } = useQuestionEngineState(exam, {
    practice: immediatePracticeReview,
    reviewAtEnd: practice && reviewTiming === "atEnd",
    onNeedMoreStems,
  });

  const practiceTimingQuery = useQuery({
    queryKey: practiceTimingQueryKey,
    queryFn: () => fetchPracticeQuestionTiming(practiceSessionId!),
    enabled:
      practice &&
      practiceSessionId != null &&
      !embeddedInLesson &&
      (state.phase === "practiceAnswer" ||
        (isFixedPracticeSession &&
          immediatePracticeReview &&
          state.phase === "question")),
  });

  const [stemTimingTick, setStemTimingTick] = useState(0);
  const clientPracticeTimingRef = useRef<ClientPracticeQuestionTiming>(
    EMPTY_CLIENT_PRACTICE_QUESTION_TIMING,
  );

  const refreshPracticeStemTimingFromServer = useCallback(async () => {
    if (!practiceSessionId) return;
    await queryClient.fetchQuery({
      queryKey: practiceTimingQueryKey,
      queryFn: () => fetchPracticeQuestionTiming(practiceSessionId),
    });
  }, [practiceSessionId, queryClient, practiceTimingQueryKey]);

  const prevPracticeSessionKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const sessionKey = `${exam?.sourceId ?? "none"}:${practiceSessionId ?? "none"}`;
    if (prevPracticeSessionKeyRef.current === sessionKey) return;
    prevPracticeSessionKeyRef.current = sessionKey;
    clientPracticeTimingRef.current = EMPTY_CLIENT_PRACTICE_QUESTION_TIMING;
  }, [exam?.sourceId, practiceSessionId]);

  useEffect(() => {
    if (state.phase !== "question") return;
    const question = questions[effectiveCurrentIndex];
    if (!question) return;
    clientPracticeTimingRef.current = switchClientPracticeQuestionTiming(
      clientPracticeTimingRef.current,
      question.id,
    );
  }, [state.phase, effectiveCurrentIndex, questions]);

  useEffect(() => {
    if (state.phase !== "question" || !practiceSessionId) return;
    const id = setInterval(() => {
      setStemTimingTick((tick) => tick + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [state.phase, practiceSessionId]);

  useEffect(() => {
    if (!tutorialMode || !exam || state.phase !== "intro") return;
    setState((current) => ({
      ...current,
      phase: "question",
      currentIndex: 0,
    }));
  }, [tutorialMode, exam, state.phase, setState]);

  useEffect(() => {
    if (
      !tutorialMode ||
      currentTour !== UCAT_QUESTION_ENGINE_TOUR ||
      currentStep !== 12 ||
      !exam
    )
      return;
    setState((current) => ({
      ...current,
      phase: "question",
      currentIndex: exam.questions.length - 1,
      showNavigator: false,
      showCalculator: false,
    }));
  }, [tutorialMode, currentTour, currentStep, exam, setState]);
  const router = useRouter();
  const { toast } = useToast();
  const { isLagging, runWithLag } = useUcatLag();
  const {
    display: calculatorDisplay,
    onKey: calculatorOnKey,
    reset: resetCalculator,
  } = useUcatCalculator();
  const [, setTick] = useState(0);
  const [showConfirmSubmitDialog, setShowConfirmSubmitDialog] = useState(false);
  const [showConfirmNextStemDialog, setShowConfirmNextStemDialog] =
    useState(false);
  const [showConfirmFinishPracticeDialog, setShowConfirmFinishPracticeDialog] =
    useState(false);
  const [practiceFinishStatus, setPracticeFinishStatus] = useState<
    "idle" | "pending" | "failed" | "complete" | "ended"
  >("idle");
  const practiceFinishStatusRef = useRef(practiceFinishStatus);
  const isFinishingPractice = practiceFinishStatus === "pending";
  const finishPracticeFailed = practiceFinishStatus === "failed";
  const finishPracticeEnded = practiceFinishStatus === "ended";
  const [showSubmitSetDialog, setShowSubmitSetDialog] = useState(false);
  const [isFinalizingExam, setIsFinalizingExam] = useState(false);
  const [isSavingPracticeUnit, setIsSavingPracticeUnit] = useState(false);
  const [submittedPracticeQuestionIds, setSubmittedPracticeQuestionIds] =
    useState<Set<string>>(() => new Set());
  const timeExpiredFiredRef = useRef<string | null>(null);
  const suppressQuestionTimingSyncRef = useRef(false);
  const practiceUnitSavePromiseRef = useRef<Promise<void> | null>(null);

  const tutorialSnapshot = useMemo<QuestionEngineTutorialSnapshot>(
    () => ({
      questionId: currentQuestion?.id ?? null,
      questionIndex: effectiveCurrentIndex,
      selectedOptionId: currentQuestion
        ? (state.selectedAnswers[currentQuestion.id] ?? null)
        : null,
      placementSnapshot: currentQuestion
        ? (state.placementSnapshots?.[currentQuestion.id] ?? {})
        : {},
      flagged: currentQuestion
        ? state.flaggedIds.includes(currentQuestion.id)
        : false,
      showCalculator: state.showCalculator,
      showNavigator: state.showNavigator,
      calculatorDisplay,
    }),
    [
      calculatorDisplay,
      currentQuestion,
      effectiveCurrentIndex,
      state.flaggedIds,
      state.selectedAnswers,
      state.showCalculator,
      state.showNavigator,
      state.placementSnapshots,
    ],
  );
  const tutorialQuestionLocked =
    tutorialMode &&
    tutorialSnapshot.questionId != null &&
    tutorialLockedQuestionIds.includes(tutorialSnapshot.questionId);

  useEffect(() => {
    if (!tutorialMode || !onTutorialStateChange) return;
    onTutorialStateChange(tutorialSnapshot);
  }, [onTutorialStateChange, tutorialMode, tutorialSnapshot]);

  const allowTutorialControl = useCallback(
    (control: QuestionEngineTutorialControl) =>
      !tutorialMode ||
      !onTutorialControl ||
      onTutorialControl(control, tutorialSnapshot) !== false,
    [onTutorialControl, tutorialMode, tutorialSnapshot],
  );

  const advanceTutorialQuestion = useCallback(() => {
    if (
      tutorialMode &&
      onTutorialRequestNext &&
      !onTutorialRequestNext(tutorialSnapshot)
    ) {
      return;
    }
    if (tutorialMode && tutorialSequential && isLastQuestion) {
      onTutorialComplete?.();
      return;
    }
    goNext();
  }, [
    goNext,
    isLastQuestion,
    onTutorialComplete,
    onTutorialRequestNext,
    tutorialMode,
    tutorialSequential,
    tutorialSnapshot,
  ]);
  useEffect(() => {
    if (!tutorialMode || !onRegisterTutorialAdvance) return;
    onRegisterTutorialAdvance(advanceTutorialQuestion);
    return () => onRegisterTutorialAdvance(() => undefined);
  }, [advanceTutorialQuestion, onRegisterTutorialAdvance, tutorialMode]);
  const engineStateRef = useRef(state);
  engineStateRef.current = state;
  const { registerExitFlush } = useExamAttemptExitSync();
  const expiredMockNextSegmentRef = useRef<{
    segment: ReturnType<typeof getNextMockSegment>;
    startedAt: number;
  } | null>(null);

  const openFinishPracticeDialog = useCallback(() => {
    if (practiceFinishStatusRef.current !== "idle") return;
    setShowConfirmFinishPracticeDialog(true);
  }, []);

  useEffect(() => {
    onRegisterFinishPracticeDialog?.(openFinishPracticeDialog);
  }, [onRegisterFinishPracticeDialog, openFinishPracticeDialog]);

  // Real UCAT: calculator closes and clears (including memory) when changing question.
  useEffect(() => {
    resetCalculator();
    setState((current) =>
      current.showCalculator ? { ...current, showCalculator: false } : current,
    );
  }, [state.currentIndex, resetCalculator, setState]);

  useEffect(() => {
    setSubmittedPracticeQuestionIds(new Set());
  }, [exam?.sourceId, practiceSessionId]);

  const examAttemptManaged =
    !learningModuleBlockId &&
    (mode === "set" || mode === "mock" || isPracticeSession);

  const managedResourceId =
    practice && practiceSessionId != null ? practiceSessionId : exam?.sourceId;

  const managedExamAttempt = useMemo(() => {
    if (
      !examAttemptManaged ||
      !activeExamAttempt ||
      managedResourceId == null ||
      activeExamAttempt.resourceId !== managedResourceId
    ) {
      return null;
    }

    return {
      attemptId: activeExamAttempt.attemptId,
      kind: activeExamAttempt.kind,
      resourceId: activeExamAttempt.resourceId,
      resultsHref: activeExamAttempt.resultsHref,
      setAttemptIdsBySetId: activeExamAttempt.setAttemptIdsBySetId,
      mockAttemptId: activeExamAttempt.mockAttemptId,
    };
  }, [examAttemptManaged, activeExamAttempt, managedResourceId]);

  const {
    recordAnswer,
    recordPlacementSnapshot,
    recordAnswersForUnit,
    handleExamCompleted,
    completePracticeSession,
    attemptIds,
    attemptStateRef,
  } = useQuestionEnginePersistence({
    mode,
    exam,
    state,
    practiceSessionId,
    onLearnProgress,
    disableQuestionAttemptLogging,
    examAttemptManaged,
    managedExamAttempt,
  });

  const finalPracticeAnswers = useMemo(() => {
    if (!exam || !practiceSessionId) return [];
    const dbMode =
      mode === "questionStem"
        ? ("question_stem" as const)
        : ("question" as const);
    return exam.questions.map((question) => {
      const placementSnapshot = state.placementSnapshots?.[question.id];
      return {
        questionId: question.id,
        ...buildPersistedQuestionResponse(
          question,
          state.selectedAnswers[question.id],
          placementSnapshot,
        ),
        isFlagged: state.flaggedIds.includes(question.id),
        wasTimed: false,
        mode: dbMode,
        submittedByStem: true,
      };
    });
  }, [
    exam,
    mode,
    practiceSessionId,
    state.flaggedIds,
    state.selectedAnswers,
    state.placementSnapshots,
  ]);

  const getFinalPracticeAnswers = useCallback(() => {
    const nowMs = Date.now();
    return finalPracticeAnswers.map((answer) => ({
      ...answer,
      timeSpentMilliseconds: getClientPracticeQuestionElapsedMilliseconds(
        answer.questionId,
        clientPracticeTimingRef.current,
        nowMs,
      ),
    }));
  }, [finalPracticeAnswers]);
  const practiceSubmissionAnswers = useRef<PracticeCompletionSnapshot["answers"] | null>(null);
  const isLocallyCompletingPractice = useCallback(
    () => practiceFinishStatusRef.current !== "idle",
    [],
  );

  const prefetchAttemptResults = useCallback(() => {
    if (practiceSessionId) {
      return queryClient.prefetchQuery({
        queryKey: practiceAttemptDetailQueryKey(practiceSessionId),
        queryFn: () => fetchPracticeAttemptDetail(practiceSessionId),
      });
    }
    if (attemptIds.setAttemptId) {
      const attemptId = attemptIds.setAttemptId;
      return queryClient.prefetchQuery({
        queryKey: setAttemptDetailQueryKey(attemptId),
        queryFn: () => fetchSetAttemptDetail(attemptId),
      });
    }
    if (attemptIds.mockAttemptId) {
      const attemptId = attemptIds.mockAttemptId;
      return queryClient.prefetchQuery({
        queryKey: mockAttemptDetailQueryKey(attemptId),
        queryFn: () => fetchMockAttemptDetail(attemptId),
      });
    }
    return Promise.resolve();
  }, [
    attemptIds.mockAttemptId,
    attemptIds.setAttemptId,
    practiceSessionId,
    queryClient,
  ]);

  // Do not let the lifecycle race the launch gate. In particular, beginning a
  // new attempt while the conflicting attempt is being discarded can produce
  // a transient EXAM_ATTEMPT_IN_PROGRESS response and leave this lifecycle
  // blocked even though the discard subsequently succeeds.
  const examAttemptLifecycleEnabled =
    examAttemptManaged && (!launchGateKind || launchGate.launchAllowed);

  const {
    serverSegmentEndsAt,
    serverSegmentKey,
    isHydrating: isHydratingExamAttempt,
    flushQuestionTiming,
  } = useExamAttemptLifecycle({
    enabled: examAttemptLifecycleEnabled,
    exam,
    state,
    setState,
    practice,
    practiceSessionId,
    attemptStateRef,
    suppressQuestionTimingSyncRef,
    isLocallyCompletingPractice,
  });
  const exitFlushRef = useRef(flushQuestionTiming);
  exitFlushRef.current = flushQuestionTiming;

  useEffect(() => {
    if (!examAttemptManaged) return;
    return registerExitFlush(async () => {
      await practiceUnitSavePromiseRef.current;
      return exitFlushRef.current(engineStateRef.current);
    });
  }, [examAttemptManaged, registerExitFlush]);

  useEffect(() => {
    const href =
      managedExamAttempt?.resultsHref ??
      (practiceSessionId
        ? `/progress/practice-sessions/${practiceSessionId}`
        : null);
    if (!href) return;
    router.prefetch(href);
  }, [managedExamAttempt?.resultsHref, practiceSessionId, router]);

  const markingOrQuestionIndex =
    state.phase === "question"
      ? state.currentIndex
      : (state.viewingQuestionIndex ?? 0);
  const getCachedContent = useRefreshedContentCache(
    questions,
    markingOrQuestionIndex,
  );

  const isSetOrMock =
    exam && (exam.sourceType === "set" || exam.sourceType === "mock");
  const isQuestionsOrStem =
    exam &&
    (exam.sourceType === "questions" || exam.sourceType === "questionStem");
  const currentSegmentTimeLimit =
    exam && (isSetOrMock || isQuestionsOrStem)
      ? getCurrentSegmentTimeLimitSeconds(exam, state)
      : null;
  const isTimed =
    currentSegmentTimeLimit != null && currentSegmentTimeLimit > 0;
  const segmentKey = exam ? getTimedSegmentKey(exam, state) : "";
  const activeServerSegmentEndsAt =
    isTimed && serverSegmentKey === segmentKey ? serverSegmentEndsAt : null;
  const remainingSeconds =
    exam && isTimed
      ? examAttemptManaged && !activeServerSegmentEndsAt
        ? null
        : getRemainingSeconds(
            exam,
            state,
            state.timerStartedAt,
            activeServerSegmentEndsAt,
          )
      : null;
  const awaitingServerSegmentStartRef = useRef(false);
  const displayRemainingSeconds =
    exam && isTimed
      ? examAttemptManaged &&
        (!activeServerSegmentEndsAt || awaitingServerSegmentStartRef.current)
        ? getRemainingSeconds(exam, state, state.timerStartedAt, null)
        : remainingSeconds
      : null;

  useEffect(() => {
    awaitingServerSegmentStartRef.current = false;
  }, [activeServerSegmentEndsAt]);

  useEffect(() => {
    if (!isTimed) return;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [isTimed]);

  useEffect(() => {
    if (!exam || remainingSeconds === null) return;
    if (practiceFinishStatusRef.current !== "idle") return;
    if (remainingSeconds > 0) {
      timeExpiredFiredRef.current = null;
      return;
    }
    if (timeExpiredFiredRef.current === String(segmentKey)) return;
    timeExpiredFiredRef.current = String(segmentKey);

    if (state.phase === "instructions") {
      awaitingServerSegmentStartRef.current = examAttemptManaged;
      setState((prev) => advanceAfterInstructionsTimeExpired(exam, prev));
      return;
    }

    if (examAttemptManaged && awaitingServerSegmentStartRef.current) {
      return;
    }

    expiredMockNextSegmentRef.current =
      exam.sourceType === "mock"
        ? {
            segment: getNextMockSegmentAfterExpiry(
              exam,
              engineStateRef.current,
            ),
            startedAt: Date.now(),
          }
        : null;

    if (state.phase === "question" && exam.sourceType === "set") {
      setState((prev) => ({
        ...prev,
        showTimeExpiredDialog: true,
        showNavigator: false,
      }));
      void handleExamCompleted().catch(() => {
        // The OK action retries completion before redirecting.
      });
      return;
    }

    const now = Date.now();
    setState((prev) => {
      const next = { ...prev, showTimeExpiredDialog: true };
      if (exam!.sourceType === "mock") {
        next.nextSegmentTimerStartedAt = now;
      }
      return next;
    });
  }, [
    exam,
    remainingSeconds,
    segmentKey,
    state.phase,
    examAttemptManaged,
    setState,
    handleExamCompleted,
  ]);

  // Warn before leaving the UCAT exam page (tab close, reload, or navigation)
  const skipBeforeUnloadRef = useRef(false);
  useEffect(() => {
    if (embeddedInLesson || tutorialMode) return;

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (skipBeforeUnloadRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [embeddedInLesson, tutorialMode]);

  const handleFinishPractice = useCallback(async () => {
    if (!exam) return false;
    await practiceUnitSavePromiseRef.current;
    clientPracticeTimingRef.current = flushActiveClientPracticeQuestionTiming(
      clientPracticeTimingRef.current,
    );

    if (practiceSessionId) {
      if (!practiceAccountId) return false;
      const snapshot = rememberPracticeCompletion(practiceAccountId, practiceSessionId, {
        answers: practiceSubmissionAnswers.current ?? getFinalPracticeAnswers(),
      });
      practiceSubmissionAnswers.current = snapshot.answers;
      await flushQuestionTiming();
      const response = await completePracticeSession.mutateAsync({
        accountId: practiceAccountId,
        sessionId: practiceSessionId,
        answers: snapshot.answers,
      });
      if (!(await settlePracticeSession(practiceSessionId, "completed"))) return false;
      if (response.earnedDiscount && (response.discountCents ?? 0) > 0) {
        toast({
          title: "Practice streak discount earned!",
          description: `You earned $${((response.discountCents ?? 0) / 100).toFixed(0)} off your next bill.`,
        });
      }
    } else if (state.phase === "question") {
      const { startIndex, endIndex } = getStemBoundaries(
        exam.questions,
        state.currentIndex,
        mode as "questions" | "questionStem",
      );
      if (disableQuestionAttemptLogging) {
        onLearnProgress?.();
      } else {
        await recordAnswersForUnit(startIndex, endIndex);
      }
    }

    reportQuestionEngineCompletion();
    setState((current) => ({
      ...current,
      phase: "practiceComplete",
      showTimeExpiredDialog: false,
      viewingQuestionIndex: null,
      practiceAnswerUnitStartIndex: undefined,
      practiceAnswerUnitEndIndex: undefined,
    }));
    if (practiceSessionId) {
      const attemptHref = `/progress/practice-sessions/${practiceSessionId}`;
      skipBeforeUnloadRef.current = true;
      if (onPracticeSessionCompleted) {
        onPracticeSessionCompleted(attemptHref, practiceSessionId);
      } else {
        if (getPracticeSession()?.sessionId === practiceSessionId) clearPracticeSession();
        router.replace(attemptHref);
      }
    }
    return true;
  }, [
    exam,
    state.phase,
    state.currentIndex,
    mode,
    recordAnswersForUnit,
    getFinalPracticeAnswers,
    disableQuestionAttemptLogging,
    onLearnProgress,
    practiceSessionId,
    practiceAccountId,
    onPracticeSessionCompleted,
    completePracticeSession,
    setState,
    toast,
    reportQuestionEngineCompletion,
    router,
    settlePracticeSession,
    flushQuestionTiming,
  ]);

  const confirmFinishPractice = useCallback(async (withLag = false) => {
    const current = practiceFinishStatusRef.current;
    if (!practice || !exam || (current !== "idle" && current !== "failed")) return;

    // Claim completion before scheduling Lag mode or yielding to a write.
    practiceFinishStatusRef.current = "pending";
    setPracticeFinishStatus("pending");
    try {
      const completed = withLag
        ? await runWithLag(handleFinishPractice)
        : await handleFinishPractice();
      if (!completed) {
        practiceFinishStatusRef.current = "failed";
        setPracticeFinishStatus("failed");
        return;
      }
      practiceFinishStatusRef.current = "complete";
      setPracticeFinishStatus("complete");
      setShowConfirmFinishPracticeDialog(false);
    } catch (error) {
      if (
        error instanceof PracticeSessionEndedError &&
        practiceSessionId &&
        await settlePracticeSession(practiceSessionId, "ended")
      ) {
        practiceFinishStatusRef.current = "ended";
        setPracticeFinishStatus("ended");
        setShowConfirmFinishPracticeDialog(false);
        return;
      }
      practiceFinishStatusRef.current = "failed";
      setPracticeFinishStatus("failed");
      captureException(error);
    }
  }, [exam, handleFinishPractice, practice, practiceSessionId, runWithLag, settlePracticeSession]);

  const needsPracticeCompletion =
    practice && (Boolean(practiceSessionId) || reviewTiming === "atEnd");
  useEffect(() => {
    if (
      needsPracticeCompletion &&
      state.phase === "practiceComplete" &&
      practiceFinishStatusRef.current === "idle"
    ) {
      void confirmFinishPractice();
    }
  }, [confirmFinishPractice, needsPracticeCompletion, state.phase]);

  const completeExamAndMaybeRedirect = useCallback(async () => {
    setIsFinalizingExam(true);
    try {
      // A short set or a backgrounded mock may finish before the initial
      // lifecycle request settles. Wait for the managed attempt IDs.
      await flushQuestionTiming();
      const { earnedDiscount, discountCents, redirectHref } =
        await handleExamCompleted();
      reportQuestionEngineCompletion();
      void queryClient.invalidateQueries({ queryKey: ["ucat-study-plan"] });
      if (earnedDiscount && discountCents > 0) {
        toast({
          title: "Practice streak discount earned!",
          description: `You earned $${(discountCents / 100).toFixed(0)} off your next bill.`,
        });
      }
      if (redirectHref) {
        skipBeforeUnloadRef.current = true;
        void prefetchAttemptResults();
        navigateToAttemptResults(redirectHref);
        return true;
      }
      return false;
    } catch (error) {
      setIsFinalizingExam(false);
      throw error;
    }
  }, [
    handleExamCompleted,
    flushQuestionTiming,
    queryClient,
    prefetchAttemptResults,
    toast,
    reportQuestionEngineCompletion,
  ]);

  const handleEndReview = useCallback(async () => {
    if (isFinalizingExam) return;
    if (!exam) return;
    if (practice && practiceSessionId) {
      await confirmFinishPractice();
      return;
    }
    if (
      exam.sourceType === "mock" &&
      state.mockCurrentSetIndex != null &&
      exam.mockSetSummaries
    ) {
      const isLastSet =
        state.mockCurrentSetIndex >= exam.mockSetSummaries.length - 1;
      const nextSeg = getNextSetSegmentFromReview(
        exam,
        state.mockCurrentSetIndex,
      );
      if (!isLastSet && nextSeg) {
        setState((current) => {
          const next = {
            ...current,
            showEndReviewDialog: false,
            reviewFilter: null,
            reviewFilterIndex: 0,
            reviewFilterIndicesSnapshot: null,
            mockCurrentSetIndex: current.mockCurrentSetIndex! + 1,
          };
          if (nextSeg.type === "instructions") {
            next.phase = "instructions";
            next.instructionsIndex = nextSeg.instructionsIndex;
            const timeLimit = nextSeg.timeLimitSeconds ?? 0;
            next.timerStartedAt = timeLimit > 0 ? Date.now() : null;
          } else {
            next.phase = "question";
            next.currentIndex = nextSeg.questionStartIndex;
            next.timerStartedAt =
              (nextSeg.timeLimitSeconds ?? 0) > 0 ? Date.now() : null;
          }
          return next;
        });
        return;
      }
    }
    const redirected = await completeExamAndMaybeRedirect();
    if (redirected) return;

    toast({
      title: "We couldn't open your attempt yet",
      description: "Your answers are still here. Please submit again.",
      variant: "destructive",
    });
    setState((current) => ({
      ...current,
      showEndReviewDialog: false,
    }));
    setShowSubmitSetDialog(false);
    setIsFinalizingExam(false);
  }, [
    isFinalizingExam,
    exam,
    practice,
    practiceSessionId,
    confirmFinishPractice,
    state.mockCurrentSetIndex,
    completeExamAndMaybeRedirect,
    setState,
    toast,
  ]);

  const requestEndReview = useCallback(() => {
    if (tutorialMode || !exam) return;

    let incomplete = getIncompleteCount(
      questions,
      state.visitedQuestionIds,
      state.selectedAnswers,
      state.placementSnapshots,
    );
    if (
      exam.sourceType === "mock" &&
      state.phase === "review" &&
      state.mockCurrentSetIndex != null &&
      exam.mockSetSummaries
    ) {
      const summary = exam.mockSetSummaries[state.mockCurrentSetIndex];
      if (summary) {
        incomplete = getIncompleteCount(
          questions.slice(summary.questionStartIndex, summary.questionEndIndex),
          state.visitedQuestionIds,
          state.selectedAnswers,
          state.placementSnapshots,
        );
      }
    }

    if (incomplete > 0) {
      setState((current) => ({
        ...current,
        showEndReviewDialog: true,
      }));
      return;
    }
    if (exam.sourceType === "set") {
      setShowSubmitSetDialog(true);
      return;
    }
    void handleEndReview();
  }, [
    tutorialMode,
    exam,
    questions,
    state.visitedQuestionIds,
    state.selectedAnswers,
    state.placementSnapshots,
    state.phase,
    state.mockCurrentSetIndex,
    setState,
    handleEndReview,
  ]);

  const hasPreviousQuestion =
    state.phase === "question" &&
    (exam?.sourceType === "mock"
      ? (() => {
          const seg = getCurrentMockSegment(exam, state);
          if (seg?.type === "questions") {
            return state.currentIndex > seg.questionStartIndex;
          }
          return state.currentIndex > 0;
        })()
      : immediatePracticeReview
        ? (() => {
            const { startIndex } = getStemBoundaries(
              questions,
              state.currentIndex,
              mode as "questions" | "questionStem",
            );
            return state.currentIndex > startIndex;
          })()
        : state.currentIndex > 0);
  const hasPreviousReviewQuestion =
    state.phase === "review" &&
    Boolean(state.reviewFilter) &&
    state.reviewFilterIndex > 0;
  const hasPreviousPracticeAnswerQuestion =
    state.phase === "practiceAnswer" &&
    (state.viewingQuestionIndex ?? 0) >
      (state.practiceAnswerUnitStartIndex ?? 0);

  const practiceMarkingResult = useMemo(
    () =>
      practice && (exam?.questions?.length ?? 0) > 0
        ? computeMarkingResult(
            exam!.questions,
            state.selectedAnswers,
            state.placementSnapshots,
          )
        : null,
    [practice, exam, state.selectedAnswers, state.placementSnapshots],
  );
  const practiceCorrectCount =
    practiceMarkingResult?.rows.filter((r) => r.points > 0).length ?? 0;

  const submitCurrentPracticeUnit = useCallback(
    (options?: { dismissTimeExpiredDialog?: boolean }) => {
      if (!exam || isSavingPracticeUnit) return;
      const { startIndex, endIndex } = getStemBoundaries(
        questions,
        state.currentIndex,
        mode as "questions" | "questionStem",
      );

      const practiceAnswerState: QuestionEngineState = {
        ...state,
        phase: "practiceAnswer",
        practiceAnswerUnitStartIndex: startIndex,
        practiceAnswerUnitEndIndex: endIndex,
        viewingQuestionIndex: startIndex,
        showNavigator: false,
        showTimeExpiredDialog: options?.dismissTimeExpiredDialog
          ? false
          : state.showTimeExpiredDialog,
      };

      // Reveal marking immediately. Persistence remains ordered in the
      // background, and navigation stays disabled until the durable writes
      // finish so a late timing snapshot cannot overwrite the next stem.
      suppressQuestionTimingSyncRef.current = true;
      setIsSavingPracticeUnit(true);
      clientPracticeTimingRef.current = flushActiveClientPracticeQuestionTiming(
        clientPracticeTimingRef.current,
      );
      setSubmittedPracticeQuestionIds((current) => {
        const next = new Set(current);
        for (let index = startIndex; index <= endIndex; index++) {
          const questionId = questions[index]?.id;
          if (questionId) next.add(questionId);
        }
        return next;
      });
      setState(practiceAnswerState);

      if (disableQuestionAttemptLogging) {
        onLearnProgress?.();
        suppressQuestionTimingSyncRef.current = false;
        setIsSavingPracticeUnit(false);
        return;
      }

      const savePromise = (async () => {
        try {
          // Keep this ordering: the timing flush updates the attempt row that
          // the answer batch creates when an autosave has not reached the
          // server yet.
          await recordAnswersForUnit(startIndex, endIndex);
          await flushQuestionTiming(practiceAnswerState);
          void Promise.all([
            refreshPracticeStemTimingFromServer(),
            queryClient.invalidateQueries({ queryKey: ["ucat-quota-usage"] }),
          ]).catch(() => {
            // Answer persistence is already durable. Timing/quota display can
            // reconcile on the next normal refresh.
          });
        } catch {
          void flushQuestionTiming(practiceAnswerState);
          toast({
            title: "Unable to save this stem",
            description:
              "Your answers are still shown here. You can continue reviewing them.",
            variant: "destructive",
          });
        } finally {
          suppressQuestionTimingSyncRef.current = false;
          setIsSavingPracticeUnit(false);
        }
      })();
      practiceUnitSavePromiseRef.current = savePromise;
      void savePromise.finally(() => {
        if (practiceUnitSavePromiseRef.current === savePromise) {
          practiceUnitSavePromiseRef.current = null;
        }
      });
    },
    [
      exam,
      isSavingPracticeUnit,
      questions,
      state,
      mode,
      disableQuestionAttemptLogging,
      onLearnProgress,
      setState,
      recordAnswersForUnit,
      flushQuestionTiming,
      refreshPracticeStemTimingFromServer,
      queryClient,
      toast,
    ],
  );

  const fixedPracticeNavigationReady =
    isFixedPracticeSession &&
    (!immediatePracticeReview || practiceTimingQuery.data != null);
  const needsFixedPracticeProgress =
    isFixedPracticeSession && !fixedPracticeNavigationReady;
  const timedPracticeStemInProgress =
    isFixedPracticeSession &&
    immediatePracticeReview &&
    (timePerQuestionSeconds ?? 0) > 0 &&
    state.phase === "question";
  const canOpenNavigator =
    (state.phase === "question" && (!practice || fixedPracticeNavigationReady)) ||
    (state.phase === "intro" && !practice) ||
    (state.phase === "practiceAnswer" &&
      fixedPracticeNavigationReady &&
      !isSavingPracticeUnit);

  const submittedPracticeIds = useMemo(
    () =>
      new Set([
        ...submittedPracticeQuestionIds,
        ...(practiceTimingQuery.data?.submittedQuestionIds ?? []),
      ]),
    [submittedPracticeQuestionIds, practiceTimingQuery.data?.submittedQuestionIds],
  );

  const firstUnfinishedFixedPracticeIndex = fixedPracticeNavigationReady
    ? questions.findIndex((question) =>
        immediatePracticeReview
          ? !submittedPracticeIds.has(question.id)
          : question.id !== currentQuestion?.id &&
            !state.visitedQuestionIds.includes(question.id),
      )
    : -1;

  const selectFixedPracticeQuestion = useCallback(
    (index: number) => {
      const target = questions[index];
      if (!target || isSavingPracticeUnit || !fixedPracticeNavigationReady) return;
      setState((current) => {
        // The server holds one active stem deadline. A timed stem must be
        // submitted before a jump can start a different answering segment.
        if (timedPracticeStemInProgress && index !== current.currentIndex) {
          return current;
        }
        const { startIndex, endIndex } = getStemBoundaries(
          questions,
          index,
          "questionStem",
        );
        // A stem with revealed feedback remains read-only on subsequent visits.
        const isSubmitted =
          immediatePracticeReview &&
          questions.slice(startIndex, endIndex + 1).some((question) =>
            submittedPracticeIds.has(question.id),
          );
        const startsTimedStem =
          immediatePracticeReview &&
          !isSubmitted &&
          (timePerQuestionSeconds ?? 0) > 0 &&
          (current.phase !== "question" ||
            questions[current.currentIndex]?.stemId !== target.stemId);

        return {
          ...current,
          currentIndex: index,
          showNavigator: false,
          phase: isSubmitted ? "practiceAnswer" : "question",
          viewingQuestionIndex: isSubmitted ? index : null,
          practiceAnswerUnitStartIndex: isSubmitted ? startIndex : undefined,
          practiceAnswerUnitEndIndex: isSubmitted ? endIndex : undefined,
          timerStartedAt: startsTimedStem ? Date.now() : current.timerStartedAt,
        };
      });
    },
    [
      fixedPracticeNavigationReady,
      immediatePracticeReview,
      isSavingPracticeUnit,
      questions,
      setState,
      submittedPracticeIds,
      timedPracticeStemInProgress,
      timePerQuestionSeconds,
    ],
  );

  const advancePracticeAnswer = useCallback(() => {
    const unitEnd = state.practiceAnswerUnitEndIndex ?? 0;
    if (
      isFixedPracticeSession &&
      (state.viewingQuestionIndex ?? 0) >= unitEnd
    ) {
      if (needsFixedPracticeProgress) return;
      selectFixedPracticeQuestion(
        unitEnd < questions.length - 1
          ? unitEnd + 1
          : firstUnfinishedFixedPracticeIndex,
      );
      return;
    }
    goNext();
  }, [
    state.practiceAnswerUnitEndIndex,
    state.viewingQuestionIndex,
    isFixedPracticeSession,
    needsFixedPracticeProgress,
    selectFixedPracticeQuestion,
    questions.length,
    firstUnfinishedFixedPracticeIndex,
    goNext,
  ]);

  const finishOrShowUnfinishedPractice = useCallback(() => {
    if (needsFixedPracticeProgress) return;
    if (firstUnfinishedFixedPracticeIndex >= 0) {
      selectFixedPracticeQuestion(firstUnfinishedFixedPracticeIndex);
      return;
    }
    openFinishPracticeDialog();
  }, [
    firstUnfinishedFixedPracticeIndex,
    needsFixedPracticeProgress,
    openFinishPracticeDialog,
    selectFixedPracticeQuestion,
  ]);

  // Disable copy, cut, paste, and enable UCAT keyboard shortcuts while the UCAT engine is open
  useEffect(() => {
    if (embeddedInLesson && !embeddedInteractionActive) return;
    const preventDefault = (event: Event) => {
      event.preventDefault();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tagName = target?.tagName;
      const inputType = target instanceof HTMLInputElement ? target.type : null;
      const isTextInput =
        tagName === "INPUT" &&
        inputType !== "button" &&
        inputType !== "checkbox" &&
        inputType !== "radio" &&
        inputType !== "reset" &&
        inputType !== "submit";
      const isEditable =
        target?.isContentEditable ||
        isTextInput ||
        tagName === "TEXTAREA" ||
        tagName === "SELECT";

      const key = event.key.toLowerCase();

      // Block common clipboard shortcuts
      if (
        (event.ctrlKey || event.metaKey) &&
        ["c", "x", "v", "a"].includes(key)
      ) {
        event.preventDefault();
        return;
      }

      if (isEditable) {
        return;
      }

      const finishStatus = practiceFinishStatusRef.current;
      if (finishStatus !== "idle") {
        if (event.altKey) {
          event.preventDefault();
          if (finishStatus === "failed" && (event.code === "KeyY" || key === "y")) {
            void confirmFinishPractice();
          }
        }
        return;
      }

      // Answer selection: A–F via physical key. After Option dead keys (iPadOS),
      // event.key can be composed (e.g. "ã") while event.code stays KeyA.
      const overlayActive =
        state.phase === "intro" ||
        state.showReadyDialog ||
        state.showTimeExpiredDialog ||
        state.showEndReviewDialog ||
        state.showNoFlaggedDialog ||
        state.showReviewInstructionsDialog ||
        showConfirmSubmitDialog ||
        showConfirmNextStemDialog ||
        showConfirmFinishPracticeDialog ||
        showSubmitSetDialog ||
        isFinalizingExam ||
        isFinishingPractice;
      const isQuestionView =
        (state.phase === "question" ||
          (state.phase === "review" && state.reviewFilter)) &&
        currentQuestion &&
        !overlayActive;
      const answerKey = getAnswerOptionShortcutKey(event);
      if (isQuestionView && answerKey) {
        const keyIndex = ANSWER_OPTION_SHORTCUT_KEYS.indexOf(answerKey);
        if (keyIndex >= 0 && currentQuestion.options[keyIndex]) {
          if (tutorialQuestionLocked) {
            event.preventDefault();
            return;
          }
          const optionId = currentQuestion.options[keyIndex].id;
          const flaggedCurrent = state.flaggedIds.includes(currentQuestion.id);
          event.preventDefault();
          void runWithLag(() => {
            if (practiceFinishStatusRef.current !== "idle") return;
            setAnswer(optionId);
            recordAnswer(currentQuestion.id, optionId, flaggedCurrent);
          });
          return;
        }
      }

      // Handle UCAT engine shortcuts (Alt/Option + key).
      // On macOS, Option+letter yields a composed character in event.key (e.g. Option+C → "ç").
      // Use event.code (physical key, e.g. "KeyC") so shortcuts work regardless of keyboard layout.
      const parts: string[] = [];
      if (event.altKey) {
        parts.push("alt");
      }
      const letterForShortcut =
        event.altKey && event.code.startsWith("Key") && event.code.length === 4
          ? event.code.slice(3).toLowerCase()
          : key;
      parts.push(letterForShortcut);
      const shortcutKey = parts.join("+");

      if (isSavingPracticeUnit) {
        const viewing = state.viewingQuestionIndex ?? 0;
        const unitStart = state.practiceAnswerUnitStartIndex ?? 0;
        const unitEnd = state.practiceAnswerUnitEndIndex ?? 0;
        const canMoveWithinRenderedStem =
          state.phase === "practiceAnswer" &&
          ((shortcutKey === "alt+p" && viewing > unitStart) ||
            (shortcutKey === "alt+n" && viewing < unitEnd));
        if (!canMoveWithinRenderedStem) {
          event.preventDefault();
          return;
        }
      }

      // When confirm practice transition dialogs are open, Alt+Y / Alt+N = Yes / No
      if (
        showConfirmSubmitDialog ||
        showConfirmNextStemDialog ||
        showConfirmFinishPracticeDialog ||
        showSubmitSetDialog ||
        state.showEndReviewDialog
      ) {
        if (shortcutKey === "alt+y") {
          event.preventDefault();
          if (showConfirmSubmitDialog) {
            void (async () => {
              await submitCurrentPracticeUnit();
              setShowConfirmSubmitDialog(false);
            })();
          } else if (showConfirmFinishPracticeDialog) {
            void confirmFinishPractice();
          } else if (showSubmitSetDialog) {
            setShowSubmitSetDialog(false);
            void handleEndReview();
          } else if (state.showEndReviewDialog) {
            void handleEndReview();
          } else {
            goNext();
            setShowConfirmNextStemDialog(false);
          }
          return;
        }
        if (shortcutKey === "alt+n") {
          event.preventDefault();
          setShowConfirmSubmitDialog(false);
          setShowConfirmNextStemDialog(false);
          setShowConfirmFinishPracticeDialog(false);
          setShowSubmitSetDialog(false);
          if (state.showEndReviewDialog) {
            setState((current) => ({
              ...current,
              showEndReviewDialog: false,
            }));
          }
          return;
        }
      }

      // When Ready to Begin dialog is open (on instructions or intro), Alt+Y / Alt+N = Yes / No
      const readyOverlay =
        !state.showTimeExpiredDialog &&
        (state.phase === "intro" || state.showReadyDialog);
      if (
        readyOverlay &&
        (shortcutKey === "alt+y" || shortcutKey === "alt+n")
      ) {
        event.preventDefault();
        if (shortcutKey === "alt+y") {
          if (state.phase === "intro" || state.showReadyDialog) {
            setState((current) =>
              exam
                ? beginQuestionsFromReadyDialog(exam, current)
                : {
                    ...current,
                    phase: "question",
                    showReadyDialog: false,
                  },
            );
          }
        } else {
          if (state.showReadyDialog) {
            setState((current) => ({ ...current, showReadyDialog: false }));
          } else if (state.phase === "intro") {
            if (instructionsScreens.length > 0) {
              setState((current) => ({
                ...current,
                phase: "instructions",
                instructionsIndex: instructionsScreens.length - 1,
              }));
            } else {
              if (onBack) onBack();
              else router.back();
            }
          }
        }
        return;
      }

      // When in instructions phase (and no Ready dialog), only Next applies (no Previous)
      if (state.phase === "instructions") {
        if (shortcutKey === "alt+n") {
          event.preventDefault();
          goNext();
        }
        return;
      }

      // When the navigator is open, Alt+C closes it instead of toggling the calculator
      if (state.showNavigator && shortcutKey === "alt+c") {
        event.preventDefault();
        setState((current) => ({ ...current, showNavigator: false }));
        return;
      }

      // In practice mode (question phase), Alt+S = Submit
      if (
        isPracticeMode &&
        state.phase === "question" &&
        isLastQuestionOfCurrentUnit &&
        shortcutKey === "alt+s"
      ) {
        event.preventDefault();
        if (confirmPracticeTransitions) {
          setShowConfirmSubmitDialog(true);
        } else {
          submitCurrentPracticeUnit();
        }
        return;
      }

      // In review mode, Alt+S returns to review screen
      if (
        state.phase === "review" &&
        state.reviewFilter &&
        shortcutKey === "alt+s"
      ) {
        event.preventDefault();
        goToReviewScreen();
        return;
      }

      // On review screen, Alt+A / Alt+I / Alt+V / Alt+E = Review All / Incomplete / Flagged / End Review
      if (state.phase === "review" && !state.reviewFilter) {
        if (shortcutKey === "alt+a") {
          event.preventDefault();
          void runWithLag(() => startReviewFilter("all"));
          return;
        }
        if (shortcutKey === "alt+i") {
          event.preventDefault();
          void runWithLag(() => startReviewFilter("incomplete"));
          return;
        }
        if (shortcutKey === "alt+v") {
          event.preventDefault();
          void runWithLag(() => startReviewFilter("flagged"));
          return;
        }
        if (shortcutKey === "alt+e") {
          event.preventDefault();
          void runWithLag(() => requestEndReview());
          return;
        }
      }

      const action = QUESTION_ENGINE_SHORTCUT_MAP[shortcutKey];

      if (!action) {
        return;
      }

      event.preventDefault();

      switch (action) {
        case "toggleCalculator": {
          // Only allow when calculator button is visible (not on review screen)
          const isReviewScreen =
            state.phase === "review" && !state.reviewFilter;
          if (!isReviewScreen && allowTutorialControl("calculator")) {
            void runWithLag(() =>
              setState((current) => ({
                ...current,
                showCalculator: !current.showCalculator,
              })),
            );
          }
          break;
        }
        case "toggleFlagForReview":
          if (!allowTutorialControl("flag")) break;
          void runWithLag(() => {
            if (practiceFinishStatusRef.current === "idle") toggleFlagCurrent();
          });
          break;
        case "previousQuestion":
          if (tutorialMode && tutorialHidePrevious) break;
          if (
            hasPreviousQuestion ||
            hasPreviousReviewQuestion ||
            hasPreviousPracticeAnswerQuestion
          ) {
            if (!allowTutorialControl("previous")) break;
            void runWithLag(() => {
              goPrevious();
            });
          }
          break;
        case "openNavigator": {
          if (canOpenNavigator && allowTutorialControl("navigator")) {
            void runWithLag(() =>
              setState((current) => ({
                ...current,
                showNavigator: !current.showNavigator,
              })),
            );
          }
          break;
        }
        case "nextQuestion":
          if (tutorialMode && tutorialHidePrimaryAction) break;
          void runWithLag(() => {
            if (
              isPracticeMode &&
              state.phase === "question" &&
              isLastQuestionOfCurrentUnit
            ) {
              if (confirmPracticeTransitions) {
                setShowConfirmSubmitDialog(true);
              } else {
                submitCurrentPracticeUnit();
              }
            } else if (isPracticeMode && state.phase === "practiceAnswer") {
              const unitEnd = state.practiceAnswerUnitEndIndex ?? 0;
              const viewing = state.viewingQuestionIndex ?? 0;
              if (viewing >= unitEnd && needsFixedPracticeProgress) return;
              if (
                embeddedInLesson &&
                viewing >= unitEnd &&
                viewing === questions.length - 1
              ) {
                return;
              }
              if (
                viewing >= unitEnd &&
                viewing === questions.length - 1 &&
                !onNeedMoreStems
              ) {
                finishOrShowUnfinishedPractice();
              } else if (viewing >= unitEnd && confirmNextStemTransitions) {
                setShowConfirmNextStemDialog(true);
              } else {
                advancePracticeAnswer();
              }
            } else if (
              practice &&
              reviewTiming === "atEnd" &&
              state.phase === "question" &&
              isLastQuestion &&
              !onNeedMoreStems
            ) {
              finishOrShowUnfinishedPractice();
            } else if (tutorialMode) {
              advanceTutorialQuestion();
            } else {
              goNext();
            }
          });
          break;
        case "reviewScreen":
          if (state.phase === "review" && state.reviewFilter) {
            void runWithLag(() => goToReviewScreen());
          }
          break;
      }
    };

    document.addEventListener("copy", preventDefault);
    document.addEventListener("cut", preventDefault);
    document.addEventListener("paste", preventDefault);
    document.addEventListener("contextmenu", preventDefault);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("copy", preventDefault);
      document.removeEventListener("cut", preventDefault);
      document.removeEventListener("paste", preventDefault);
      document.removeEventListener("contextmenu", preventDefault);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    state.phase,
    state.instructionsIndex,
    state.showReadyDialog,
    state.showNavigator,
    canOpenNavigator,
    advancePracticeAnswer,
    finishOrShowUnfinishedPractice,
    needsFixedPracticeProgress,
    state.reviewFilter,
    state.showTimeExpiredDialog,
    state.showEndReviewDialog,
    state.showNoFlaggedDialog,
    state.showReviewInstructionsDialog,
    state.flaggedIds,
    state.currentIndex,
    state.viewingQuestionIndex,
    state.practiceAnswerUnitEndIndex,
    state.practiceAnswerUnitStartIndex,
    currentQuestion,
    setState,
    setAnswer,
    recordAnswer,
    recordAnswersForUnit,
    goNext,
    goPrevious,
    toggleFlagCurrent,
    goToReviewScreen,
    startReviewFilter,
    requestEndReview,
    submitCurrentPracticeUnit,
    isPracticeMode,
    practice,
    reviewTiming,
    isLastQuestion,
    onNeedMoreStems,
    isLastQuestionOfCurrentUnit,
    confirmPracticeTransitions,
    confirmNextStemTransitions,
    showConfirmSubmitDialog,
    showConfirmNextStemDialog,
    showConfirmFinishPracticeDialog,
    showSubmitSetDialog,
    confirmFinishPractice,
    handleEndReview,
    hasPreviousQuestion,
    hasPreviousReviewQuestion,
    hasPreviousPracticeAnswerQuestion,
    questions,
    mode,
    runWithLag,
    router,
    instructionsScreens.length,
    onBack,
    advanceTutorialQuestion,
    allowTutorialControl,
    tutorialHidePrevious,
    tutorialHidePrimaryAction,
    tutorialMode,
    tutorialQuestionLocked,
    isSavingPracticeUnit,
    isFinalizingExam,
    isFinishingPractice,
    embeddedInLesson,
    embeddedInteractionActive,
    exam,
  ]);

  useEffect(() => {
    if (!onPracticeStatsChange) return;
    if (!practice || embeddedInLesson || !exam) {
      onPracticeStatsChange(null);
      return;
    }

    const submittedIds =
      reviewTiming === "atEnd"
        ? new Set([
            ...Object.keys(state.selectedAnswers),
            ...Object.keys(state.placementSnapshots ?? {}),
          ])
        : submittedPracticeIds;
    const submittedRows = questions.filter((question) =>
      submittedIds.has(question.id),
    );
    const markingResult = computeMarkingResult(
      questions,
      state.selectedAnswers,
      state.placementSnapshots,
    );
    const correctCount = markingResult.rows.filter(
      (row) => submittedIds.has(row.question.id) && row.points > 0,
    ).length;
    const answeredCount = submittedRows.length;
    const progressIndex =
      state.phase === "practiceAnswer" && state.viewingQuestionIndex != null
        ? state.viewingQuestionIndex
        : effectiveCurrentIndex;
    const currentQuestionNumber = Math.min(
      Math.max(progressIndex + 1, 1),
      Math.max(questions.length, 1),
    );
    const persistedSecondsByQuestionId =
      practiceTimingQuery.data?.persistedSecondsByQuestionId ?? {};
    const totalAnsweredTimeSeconds = Array.from(submittedIds).reduce(
      (total, questionId) => {
        const clientSeconds = Math.floor(
          getClientPracticeQuestionElapsedMilliseconds(
            questionId,
            clientPracticeTimingRef.current,
          ) / 1000,
        );
        return (
          total +
          Math.max(
            0,
            persistedSecondsByQuestionId[questionId] ?? 0,
            clientSeconds,
          )
        );
      },
      0,
    );
    const sessionTimeSeconds = questions.reduce((total, question) => {
      const clientSeconds = Math.floor(
        getClientPracticeQuestionElapsedMilliseconds(
          question.id,
          clientPracticeTimingRef.current,
        ) / 1000,
      );
      return (
        total +
        Math.max(
          0,
          persistedSecondsByQuestionId[question.id] ?? 0,
          clientSeconds,
        )
      );
    }, 0);

    const timingPhase =
      state.phase === "practiceAnswer" ? "practiceAnswer" : "question";
    const stemBounds =
      timingPhase === "practiceAnswer" &&
      state.practiceAnswerUnitStartIndex != null &&
      state.practiceAnswerUnitEndIndex != null
        ? {
            startIndex: state.practiceAnswerUnitStartIndex,
            endIndex: state.practiceAnswerUnitEndIndex,
          }
        : getStemBoundaries(
            questions,
            effectiveCurrentIndex,
            mode as "questions" | "questionStem",
          );

    const nowMs = Date.now();
    const { stemTimeSeconds, stemQuestionTimes } =
      timingPhase === "practiceAnswer"
        ? computeReconciledStemQuestionTimes(
            questions,
            stemBounds.startIndex,
            stemBounds.endIndex,
            persistedSecondsByQuestionId,
            clientPracticeTimingRef.current,
            nowMs,
          )
        : computeClientStemQuestionTimes(
            questions,
            stemBounds.startIndex,
            stemBounds.endIndex,
            clientPracticeTimingRef.current,
            nowMs,
          );

    onPracticeStatsChange({
      answeredCount,
      correctCount,
      incorrectCount: Math.max(0, answeredCount - correctCount),
      revealAccuracy: reviewTiming === "afterEachStem",
      totalAnsweredTimeSeconds,
      sessionTimeSeconds,
      currentQuestionNumber,
      totalQuestionLabel: onNeedMoreStems
        ? "Unlimited"
        : String(questions.length),
      timingPhase,
      stemTimeSeconds,
      stemQuestionTimes,
    });
  }, [
    onPracticeStatsChange,
    practice,
    reviewTiming,
    embeddedInLesson,
    exam,
    questions,
    state.visitedQuestionIds,
    state.selectedAnswers,
    state.placementSnapshots,
    state.phase,
    state.viewingQuestionIndex,
    state.practiceAnswerUnitStartIndex,
    state.practiceAnswerUnitEndIndex,
    effectiveCurrentIndex,
    mode,
    onNeedMoreStems,
    practiceTimingQuery.data,
    submittedPracticeIds,
    stemTimingTick,
  ]);

  if (invalidLearningMode) {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
        Learning module questions must use question or question stem mode.
      </div>
    );
  }

  if (launchGateKind && launchGate.isCheckingLaunch) {
    return (
      <QuestionEngineLoadingSkeleton
        label="Checking for in-progress attempts"
        isPracticeMode={isPracticeMode}
        embeddedInLesson={embeddedInLesson}
        fillAvailableHeight={fillAvailableHeight}
      />
    );
  }

  if (launchGateKind && !launchGate.launchAllowed) {
    return (
      <ExamAttemptConflictDialog
        open={Boolean(launchGate.conflictActive)}
        active={launchGate.conflictActive}
        pendingLabel={mode === "mock" ? "this mock exam" : "this question set"}
        isDiscarding={launchGate.isDiscardingConflict}
        error={launchGate.discardError}
        onDiscardAndContinue={() =>
          void launchGate.discardConflictAndContinue()
        }
        onCancel={() => router.back()}
      />
    );
  }

  if ((mode === "set" || mode === "mock") && query.isLoading) {
    return (
      <QuestionEngineLoadingSkeleton
        label="Loading exam"
        isPracticeMode={isPracticeMode}
        embeddedInLesson={embeddedInLesson}
        fillAvailableHeight={fillAvailableHeight}
      />
    );
  }

  if (isHydratingExamAttempt) {
    return (
      <QuestionEngineLoadingSkeleton
        label="Resuming attempt"
        isPracticeMode={isPracticeMode}
        embeddedInLesson={embeddedInLesson}
        fillAvailableHeight={fillAvailableHeight}
      />
    );
  }

  if (
    ((mode === "set" || mode === "mock") && query.error) ||
    !exam ||
    exam.questions.length === 0
  ) {
    return (
      <div className="rounded-ucatShell bg-card p-4 text-sm text-card-foreground text-red-600 shadow-sm dark:text-red-400">
        Unable to load questions for this {mode}. Ensure student has access via
        UCAT views and the selected source contains questions.
      </div>
    );
  }

  const flaggedCurrent = currentQuestion
    ? state.flaggedIds.includes(currentQuestion.id)
    : false;
  const currentInstructionsScreen =
    state.phase === "instructions" &&
    instructionsScreens[state.instructionsIndex];
  const currentInstructionsSectionTitle = (() => {
    if (exam.sourceType !== "mock" || state.phase !== "instructions") {
      return exam.title;
    }
    const currentSegmentIndex = exam.mockTimingSegments?.findIndex(
      (segment) =>
        segment.type === "instructions" &&
        segment.instructionsIndex === state.instructionsIndex,
    );
    if (currentSegmentIndex == null || currentSegmentIndex < 0) {
      return exam.title;
    }
    const nextQuestionsSegment = exam.mockTimingSegments
      ?.slice(currentSegmentIndex + 1)
      .find((segment) => segment.type === "questions");
    if (!nextQuestionsSegment || nextQuestionsSegment.type !== "questions") {
      return exam.title;
    }
    return (
      exam.questions[nextQuestionsSegment.questionStartIndex]?.sectionName ??
      exam.mockSetSummaries?.[nextQuestionsSegment.setIndex]?.name ??
      exam.title
    );
  })();
  const isInstructionsPhase = state.phase === "instructions";
  const isReviewPhase = state.phase === "review";
  const isMarkingPhase = state.phase === "marking";
  const isMockScorePhase = state.phase === "mockScore";
  const isResultsPhase = isMarkingPhase || isMockScorePhase;
  const isPracticeAnswerPhase = state.phase === "practiceAnswer";
  const practiceAnswerViewingIndex = state.viewingQuestionIndex ?? 0;
  const practiceAnswerUnitEndIndex =
    state.practiceAnswerUnitEndIndex ?? practiceAnswerViewingIndex;
  const isLeavingPracticeAnswerUnit =
    practiceAnswerViewingIndex >= practiceAnswerUnitEndIndex;
  const isSavingPracticeTransition =
    isSavingPracticeUnit && isLeavingPracticeAnswerUnit;
  const isPracticeCompletePhase = state.phase === "practiceComplete";
  const showPracticeResult = !needsPracticeCompletion || practiceFinishStatus === "complete";
  const isLoadingMorePhase = state.phase === "loadingMore";
  const hasRetainedLoadingContent = immediatePracticeReview
    ? state.viewingQuestionIndex != null &&
      questions[state.viewingQuestionIndex] != null
    : currentQuestion != null;
  const isReviewScreen = isReviewPhase && !state.reviewFilter;
  const isReviewMode = isReviewPhase && state.reviewFilter;
  const questionLabel = (() => {
    if (
      onNeedMoreStems &&
      (state.phase === "question" ||
        state.phase === "practiceAnswer" ||
        state.phase === "loadingMore")
    ) {
      const index =
        state.phase !== "question" && state.viewingQuestionIndex != null
          ? state.viewingQuestionIndex
          : effectiveCurrentIndex;
      return `${Math.max(0, index) + 1} of Unlimited`;
    }
    if (
      (isResultsPhase || isPracticeAnswerPhase) &&
      state.viewingQuestionIndex != null
    ) {
      const viewing = state.viewingQuestionIndex;
      if (isPracticeAnswerPhase) {
        return `${viewing + 1} of ${questions.length}`;
      }
      const q = questions[viewing];
      const displayIndex = q ? q.index + 1 : viewing + 1;
      return `${displayIndex} of ${questions.length}`;
    }
    if (isReviewMode && reviewFilterIndices.length > 0) {
      if (
        exam?.sourceType === "mock" &&
        state.mockCurrentSetIndex != null &&
        exam.mockSetSummaries
      ) {
        const summary = exam.mockSetSummaries[state.mockCurrentSetIndex];
        if (summary) {
          const posInSet =
            effectiveCurrentIndex - summary.questionStartIndex + 1;
          const setSize = summary.questionEndIndex - summary.questionStartIndex;
          return `${posInSet} of ${setSize}`;
        }
      }
      return `${effectiveCurrentIndex + 1} of ${questions.length}`;
    }
    if (exam?.sourceType === "mock" && state.phase === "question") {
      const seg = getCurrentMockSegment(exam, state);
      if (seg?.type === "questions") {
        const posInSet = state.currentIndex - seg.questionStartIndex + 1;
        const setSize = seg.questionEndIndex - seg.questionStartIndex;
        return `${posInSet} of ${setSize}`;
      }
    }
    return `${Math.min(effectiveCurrentIndex + 1, questions.length)} of ${questions.length}`;
  })();
  const hasPreviousInstructions = false;
  const showReadyToBeginDialog =
    !state.showTimeExpiredDialog &&
    (state.phase === "intro" || state.showReadyDialog);
  const overlayActive =
    showReadyToBeginDialog ||
    state.showTimeExpiredDialog ||
    state.showEndReviewDialog ||
    state.showNoFlaggedDialog ||
    state.showReviewInstructionsDialog ||
    showConfirmSubmitDialog ||
    showConfirmNextStemDialog ||
    showConfirmFinishPracticeDialog ||
    showSubmitSetDialog ||
    isFinalizingExam ||
    isFinishingPractice ||
    finishPracticeFailed ||
    finishPracticeEnded;

  const navigatorButton = canOpenNavigator ? (
    <UcatExamActionButton
      data-tour="question-engine-navigator"
      onClick={() => {
        if (!allowTutorialControl("navigator")) return;
        void runWithLag(() =>
          setState((current) => ({
            ...current,
            showNavigator: !current.showNavigator,
          })),
        );
      }}
      icon={<Navigation className="h-4 w-4" />}
    >
      <span className="text-[14pt]">
        Na<span className="underline">v</span>igator
      </span>
    </UcatExamActionButton>
  ) : null;

  const incompleteCount = (() => {
    const count = getIncompleteCount(
      questions,
      state.visitedQuestionIds,
      state.selectedAnswers,
      state.placementSnapshots,
    );
    if (
      exam?.sourceType === "mock" &&
      state.phase === "review" &&
      state.mockCurrentSetIndex != null &&
      exam.mockSetSummaries
    ) {
      const summary = exam.mockSetSummaries[state.mockCurrentSetIndex];
      if (summary) {
        const setQuestions = questions.slice(
          summary.questionStartIndex,
          summary.questionEndIndex,
        );
        return getIncompleteCount(
          setQuestions,
          state.visitedQuestionIds,
          state.selectedAnswers,
          state.placementSnapshots,
        );
      }
    }
    return count;
  })();

  function handleTimeExpiredOk() {
    if (!exam || practiceFinishStatusRef.current !== "idle") return;

    if (state.timeExpiredFromInstructions) {
      setState((current) => ({
        ...current,
        showTimeExpiredDialog: false,
        timeExpiredFromInstructions: false,
      }));
      return;
    }

    if (
      practice &&
      reviewTiming === "atEnd" &&
      (exam.practiceSessionTimeLimitSeconds ?? 0) > 0
    ) {
      void confirmFinishPractice(true);
      return;
    }

    if (
      practice &&
      reviewTiming === "atEnd" &&
      (exam.sourceType === "questions" || exam.sourceType === "questionStem")
    ) {
      const { startIndex, endIndex } = getStemBoundaries(
        questions,
        state.currentIndex,
        exam.sourceType,
      );
      const nextQuestionIndex = endIndex + 1;
      if (nextQuestionIndex >= questions.length && !onNeedMoreStems) {
        void confirmFinishPractice(true);
        return;
      }
      void runWithLag(async () => {
        if (practiceFinishStatusRef.current !== "idle") return;
        await recordAnswersForUnit(startIndex, endIndex);
        await flushQuestionTiming();
        if (practiceFinishStatusRef.current !== "idle") return;
        if (nextQuestionIndex >= questions.length && onNeedMoreStems) {
          const seenStemIds = [
            ...new Set(
              questions
                .map((question) => question.stemId)
                .filter((id): id is string => id != null),
            ),
          ];
          setState((current) => ({
            ...current,
            showTimeExpiredDialog: false,
            phase: "loadingMore",
            currentIndex: endIndex,
            loadingMoreTargetIndex: nextQuestionIndex,
            loadingMoreExcludeStemIds: seenStemIds,
          }));
          return;
        }
        setState((current) => ({
          ...current,
          showTimeExpiredDialog: false,
          phase: "question",
          currentIndex: Math.min(nextQuestionIndex, questions.length - 1),
          timerStartedAt:
            nextQuestionIndex < questions.length &&
            exam.timePerQuestionSeconds != null &&
            exam.timePerQuestionSeconds > 0
              ? Date.now()
              : current.timerStartedAt,
        }));
      });
      return;
    }

    // Practice mode (questions/questionStem): transition to answer view
    if (exam.sourceType === "questions" || exam.sourceType === "questionStem") {
      void runWithLag(() =>
        submitCurrentPracticeUnit({ dismissTimeExpiredDialog: true }),
      );
      return;
    }

    if (exam.sourceType === "set") {
      void runWithLag(async () => {
        const redirected = await completeExamAndMaybeRedirect();
        if (redirected) return;
        toast({
          title: "We couldn't open your attempt yet",
          description: "Your answers are still here. Select OK to try again.",
          variant: "destructive",
        });
        setIsFinalizingExam(false);
      });
      return;
    }
    const capturedNextSegment = expiredMockNextSegmentRef.current;
    const nextSeg =
      capturedNextSegment != null
        ? capturedNextSegment.segment
        : getNextMockSegmentAfterExpiry(exam, state);
    expiredMockNextSegmentRef.current = null;
    if (!nextSeg) {
      void runWithLag(async () => {
        const redirected = await completeExamAndMaybeRedirect();
        if (redirected) return;
        toast({
          title: "We couldn't open your attempt yet",
          description: "Your answers are still here. Select OK to try again.",
          variant: "destructive",
        });
        setIsFinalizingExam(false);
      });
      return;
    }
    void runWithLag(async () => {
      const current = engineStateRef.current;
      const advanced = advanceMockAfterTimeExpired(
        exam,
        current,
        nextSeg,
        capturedNextSegment?.startedAt ??
          current.nextSegmentTimerStartedAt ??
          Date.now(),
      );
      if (advanced.phase === "mockScore") {
        const redirected = await completeExamAndMaybeRedirect();
        if (redirected) return;
        toast({
          title: "We couldn't open your attempt yet",
          description: "Your answers are still here. Select OK to try again.",
          variant: "destructive",
        });
        setIsFinalizingExam(false);
        return;
      }
      setState(advanced);
    });
  }

  const overlay =
    overlayActive || isLagging ? (
      <>
        {showReadyToBeginDialog ? (
          <div className="absolute inset-0 z-30 grid place-items-center p-6">
            <EngineIntroDialog
              title={
                mode === "mock"
                  ? "Ready to Begin Exam"
                  : "Ready to Begin Practice Set"
              }
              description="If you are ready to begin the exam, select the Yes button. Otherwise, select the No button to return to the previous screen."
              onStart={() =>
                void runWithLag(() => {
                  setState((current) =>
                    beginQuestionsFromReadyDialog(exam, current),
                  );
                })
              }
              onCancel={() =>
                void runWithLag(() =>
                  setState((current) =>
                    current.showReadyDialog
                      ? { ...current, showReadyDialog: false }
                      : instructionsScreens.length > 0
                        ? {
                            ...current,
                            phase: "instructions",
                            instructionsIndex: instructionsScreens.length - 1,
                          }
                        : { ...current, phase: "intro" },
                  ),
                )
              }
            />
          </div>
        ) : null}

        {showConfirmSubmitDialog ? (
          <div className="absolute inset-0 z-30 grid place-items-center bg-black/20 p-6">
            <ConfirmSubmitDialog
              onConfirm={() =>
                void runWithLag(async () => {
                  await submitCurrentPracticeUnit();
                  setShowConfirmSubmitDialog(false);
                })
              }
              onCancel={() => setShowConfirmSubmitDialog(false)}
            />
          </div>
        ) : null}

        {showConfirmNextStemDialog ? (
          <div className="absolute inset-0 z-30 grid place-items-center bg-black/20 p-6">
            <ConfirmNextStemDialog
              onConfirm={() =>
                void runWithLag(() => {
                  advancePracticeAnswer();
                  setShowConfirmNextStemDialog(false);
                })
              }
              onCancel={() => setShowConfirmNextStemDialog(false)}
            />
          </div>
        ) : null}

        {showConfirmFinishPracticeDialog || finishPracticeFailed ? (
          <div className="absolute inset-0 z-30 grid place-items-center bg-black/20 p-6">
            <ConfirmFinishPracticeDialog
              submitsCurrentStem={state.phase === "question"}
              isSubmitting={isFinishingPractice}
              failed={finishPracticeFailed}
              onConfirm={() => void confirmFinishPractice(true)}
              onCancel={() => {
                if (practiceFinishStatusRef.current === "idle") setShowConfirmFinishPracticeDialog(false);
              }}
            />
          </div>
        ) : null}

        {finishPracticeEnded ? (
          <div className="absolute inset-0 z-30 grid place-items-center bg-black/20 p-6">
            <EndedPracticeDialog
              message={PRACTICE_SESSION_ENDED_MESSAGE}
              onExit={() => {
                skipBeforeUnloadRef.current = true;
                if (getPracticeSession()?.sessionId === practiceSessionId) clearPracticeSession();
                router.replace("/practice");
              }}
            />
          </div>
        ) : null}

        {state.showTimeExpiredDialog && practiceFinishStatus === "idle" ? (
          <div className="absolute inset-0 z-[35] grid place-items-center bg-black/20 p-6">
            <TimeExpiredDialog
              isSetMode={exam?.sourceType === "set"}
              isPracticeMode={
                exam?.sourceType === "questions" ||
                exam?.sourceType === "questionStem"
              }
              practiceReviewAtEnd={
                reviewTiming === "atEnd" &&
                (exam?.practiceSessionTimeLimitSeconds ?? 0) > 0
              }
              onOk={() => {
                if (practice && reviewTiming === "atEnd" && !state.timeExpiredFromInstructions) {
                  handleTimeExpiredOk();
                } else {
                  void runWithLag(handleTimeExpiredOk);
                }
              }}
            />
          </div>
        ) : null}

        {state.showEndReviewDialog && practiceFinishStatus === "idle" ? (
          <div className="absolute inset-0 z-40 grid place-items-center bg-black/20 p-6">
            <EndReviewDialog
              incompleteCount={incompleteCount}
              isSubmitting={isFinalizingExam}
              onConfirm={() => void runWithLag(handleEndReview)}
              onCancel={() =>
                void runWithLag(() =>
                  setState((current) => ({
                    ...current,
                    showEndReviewDialog: false,
                  })),
                )
              }
            />
          </div>
        ) : null}

        {showSubmitSetDialog ? (
          <div className="absolute inset-0 z-40 grid place-items-center bg-black/20 p-6">
            <SubmitSetDialog
              isSubmitting={isFinalizingExam}
              onConfirm={() =>
                void runWithLag(() => {
                  setShowSubmitSetDialog(false);
                  void handleEndReview();
                })
              }
              onCancel={() =>
                void runWithLag(() => setShowSubmitSetDialog(false))
              }
            />
          </div>
        ) : null}

        {isFinalizingExam ? (
          <QuestionEngineFinalizingOverlay label="Submitting attempt..." />
        ) : null}

        {isFinishingPractice ? (
          <QuestionEngineFinalizingOverlay label="Finishing practice..." />
        ) : null}

        {state.showNoFlaggedDialog ? (
          <div className="absolute inset-0 z-40 grid place-items-center bg-black/20 p-6">
            <NoFlaggedDialog
              onClose={() =>
                void runWithLag(() =>
                  setState((current) => ({
                    ...current,
                    showNoFlaggedDialog: false,
                  })),
                )
              }
            />
          </div>
        ) : null}

        {state.showReviewInstructionsDialog ? (
          <div className="absolute inset-0 z-40 grid place-items-center bg-black/20 p-6">
            <ReviewInstructionsDialog
              onClose={() =>
                void runWithLag(() =>
                  setState((current) => ({
                    ...current,
                    showReviewInstructionsDialog: false,
                  })),
                )
              }
            />
          </div>
        ) : null}

        {isLagging ? (
          <div
            className="absolute inset-0 z-50 cursor-wait bg-transparent"
            aria-hidden="true"
          />
        ) : null}
      </>
    ) : null;

  const headerRight = (
    <div className="flex flex-col items-end gap-0.5">
      {isTimed && displayRemainingSeconds !== null ? (
        <div
          className="text-[12pt] font-normal"
          role="timer"
          aria-label={`Time remaining ${formatTimeRemaining(displayRemainingSeconds)}`}
        >
          <span className="mr-1">Time Remaining</span>
          <span>{formatTimeRemaining(displayRemainingSeconds)}</span>
        </div>
      ) : null}
      {!isInstructionsPhase && !isReviewScreen ? (
        <span className="text-[12pt] font-normal">{questionLabel}</span>
      ) : null}
    </div>
  );

  return (
    <>
      <div
        data-tour="question-engine-shell"
        className={cn(
          isPracticeMode
            ? practiceEngineShellClassName({
                embeddedInLesson,
                fillAvailableHeight,
              })
            : "contents",
        )}
      >
        <UcatExamShell
          sectionTitle={
            isLoadingMorePhase
              ? `${exam.title} – Loading…`
              : isPracticeCompletePhase && showPracticeResult
                ? `${exam.title} – Complete`
                : isResultsPhase
                  ? `${exam.title} – Results`
                  : isReviewScreen
                    ? exam.title
                    : isInstructionsPhase
                      ? currentInstructionsSectionTitle
                      : (currentQuestion?.sectionName ?? exam.title)
          }
          sectionTitleRight={
            isReviewScreen
              ? isTimed && displayRemainingSeconds !== null
                ? headerRight
                : null
              : !isInstructionsPhase || isTimed
                ? headerRight
                : null
          }
          toolLeft={
            isResultsPhase ? null : isReviewScreen ? (
              <button
                type="button"
                className="inline-flex items-center gap-1 hover:text-[#fffd6f]"
                onClick={() =>
                  void runWithLag(() =>
                    setState((current) => ({
                      ...current,
                      showReviewInstructionsDialog: true,
                    })),
                  )
                }
              >
                <span className="text-[13pt]">Review</span>
              </button>
            ) : isInstructionsPhase ? null : (
              <>
                {backHref && !isPracticeMode ? (
                  <Link
                    href={backHref}
                    className="inline-flex items-center gap-1 hover:text-[#fffd6f]"
                    onClick={(e) => {
                      if (onBack) {
                        e.preventDefault();
                        onBack();
                      }
                    }}
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span className="text-[13pt]">Back</span>
                  </Link>
                ) : null}
                <button
                  type="button"
                  data-tour="question-engine-calculator"
                  className="inline-flex items-center gap-1 hover:text-[#fffd6f]"
                  onClick={() => {
                    if (!allowTutorialControl("calculator")) return;
                    void runWithLag(() =>
                      setState((current) => ({
                        ...current,
                        showCalculator: !current.showCalculator,
                      })),
                    );
                  }}
                >
                  <Calculator className="h-4 w-4" />
                  <span className="text-[13pt]">
                    <span className="underline">C</span>alculator
                  </span>
                </button>
              </>
            )
          }
          toolRight={
            isResultsPhase ||
            isReviewScreen ||
            isInstructionsPhase ||
            isPracticeAnswerPhase ||
            isPracticeCompletePhase ||
            isLoadingMorePhase ? null : (
              <button
                type="button"
                data-tour="question-engine-flag"
                className="inline-flex items-center gap-1 hover:text-[#fffd6f]"
                onClick={() => {
                  if (!allowTutorialControl("flag")) return;
                  void runWithLag(() => {
                    if (practiceFinishStatusRef.current === "idle") toggleFlagCurrent();
                  });
                }}
              >
                {flaggedCurrent ? (
                  <span
                    className="inline-flex items-center rounded-sm px-0.5 py-0.5"
                    style={{
                      backgroundColor: UCAT_COLORS.highlightYellow,
                      color: UCAT_COLORS.primaryBlueDark,
                    }}
                  >
                    <Flag className="h-4 w-4" />
                  </span>
                ) : (
                  <Flag className="h-4 w-4" />
                )}
                <span className="text-[13pt]">
                  <span className="underline">F</span>lag for Review
                </span>
              </button>
            )
          }
          footerLeft={
            isResultsPhase ? null : isReviewScreen && tutorialMode ? (
              <UcatExamActionButton
                data-tour="question-engine-finish-tutorial"
                onClick={() => onTutorialComplete?.()}
                icon={<LogOut className="h-4 w-4" />}
              >
                <span className="text-[14pt]">{tutorialFinishLabel}</span>
              </UcatExamActionButton>
            ) : isReviewScreen ? (
              <UcatExamActionButton
                onClick={() => void runWithLag(() => requestEndReview())}
                icon={<LogOut className="h-4 w-4" />}
              >
                <span className="text-[14pt]">
                  <span className="underline">E</span>nd Review
                </span>
              </UcatExamActionButton>
            ) : isReviewMode ? (
              <UcatExamActionButton
                onClick={() => void runWithLag(() => goToReviewScreen())}
                icon={<Navigation className="h-4 w-4" />}
              >
                <span className="text-[14pt]">
                  Review <span className="underline">S</span>creen
                </span>
              </UcatExamActionButton>
            ) : isInstructionsPhase ? null : null
          }
          footerRight={
            isLoadingMorePhase ? (
              <UcatExamActionButton
                disabled
                variant="highlight"
                icon={<Loader2 className="h-4 w-4 animate-spin" />}
              >
                <span className="text-[14pt]">Loading next stem…</span>
              </UcatExamActionButton>
            ) : isPracticeAnswerPhase ? (
              <>
                {(state.viewingQuestionIndex ?? 0) >
                (state.practiceAnswerUnitStartIndex ?? 0) ? (
                  <UcatExamActionButton
                    onClick={() => void runWithLag(() => goPrevious())}
                    icon={<ArrowLeft className="h-4 w-4" />}
                  >
                    <span className="text-[14pt]">
                      <span className="underline">P</span>revious
                    </span>
                  </UcatExamActionButton>
                ) : null}
                {navigatorButton}
                {isLeavingPracticeAnswerUnit && needsFixedPracticeProgress ? (
                  <UcatExamActionButton
                    variant="highlight"
                    disabled={!practiceTimingQuery.isError || practiceTimingQuery.isFetching}
                    onClick={() => void practiceTimingQuery.refetch()}
                  >
                    <span className="text-[14pt]">
                      {practiceTimingQuery.isError && !practiceTimingQuery.isFetching
                        ? "Retry loading progress"
                        : "Loading progress…"}
                    </span>
                  </UcatExamActionButton>
                ) : (state.viewingQuestionIndex ?? 0) === questions.length - 1 &&
                !onNeedMoreStems ? (
                  embeddedInLesson ? null : (
                    <UcatExamActionButton
                      disabled={isSavingPracticeTransition}
                      data-tour="question-engine-finish-practice"
                      onClick={() =>
                        void runWithLag(() => {
                          finishOrShowUnfinishedPractice();
                        })
                      }
                      variant="highlight"
                      icon={
                        isSavingPracticeTransition ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <ArrowRight className="h-4 w-4" />
                        )
                      }
                      iconRight
                    >
                      <span className="text-[14pt]">
                        {isSavingPracticeTransition
                          ? "Saving..."
                          : firstUnfinishedFixedPracticeIndex >= 0
                            ? "Next question"
                            : "Finish"}
                      </span>
                    </UcatExamActionButton>
                  )
                ) : (
                  <UcatExamActionButton
                    disabled={isSavingPracticeTransition}
                    onClick={() =>
                      void runWithLag(() => {
                        const unitEnd = state.practiceAnswerUnitEndIndex ?? 0;
                        const viewing = state.viewingQuestionIndex ?? 0;
                        const isGoingToNextStem = viewing >= unitEnd;
                        if (isGoingToNextStem && confirmNextStemTransitions) {
                          setShowConfirmNextStemDialog(true);
                        } else {
                          advancePracticeAnswer();
                        }
                      })
                    }
                    variant="highlight"
                    icon={
                      isSavingPracticeTransition ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ArrowRight className="h-4 w-4" />
                      )
                    }
                    iconRight
                  >
                    <span className="text-[14pt]">
                      {isSavingPracticeTransition ? (
                        "Saving..."
                      ) : (state.viewingQuestionIndex ?? 0) >=
                        (state.practiceAnswerUnitEndIndex ?? 0) ? (
                        <>
                          <span className="underline">N</span>ext question
                        </>
                      ) : (
                        <>
                          <span className="underline">N</span>ext
                        </>
                      )}
                    </span>
                  </UcatExamActionButton>
                )}
              </>
            ) : isResultsPhase ? null : isReviewScreen ? (
              <>
                <UcatExamActionButton
                  onClick={() =>
                    void runWithLag(() => startReviewFilter("all"))
                  }
                  icon={<Search className="h-4 w-4" />}
                >
                  <span className="text-[14pt]">
                    Review <span className="underline">A</span>ll
                  </span>
                </UcatExamActionButton>
                <UcatExamActionButton
                  onClick={() =>
                    void runWithLag(() => startReviewFilter("incomplete"))
                  }
                  icon={<X className="h-4 w-4" />}
                >
                  <span className="text-[14pt]">
                    Review <span className="underline">I</span>ncomplete
                  </span>
                </UcatExamActionButton>
                <UcatExamActionButton
                  onClick={() =>
                    void runWithLag(() => startReviewFilter("flagged"))
                  }
                  icon={<Flag className="h-4 w-4" />}
                >
                  <span className="text-[14pt]">
                    Re<span className="underline">v</span>iew Flagged
                  </span>
                </UcatExamActionButton>
              </>
            ) : isReviewMode ? (
              <>
                {state.reviewFilterIndex > 0 ? (
                  <UcatExamActionButton
                    onClick={() => void runWithLag(() => goPrevious())}
                    icon={<ArrowLeft className="h-4 w-4" />}
                  >
                    <span className="text-[14pt]">
                      <span className="underline">P</span>revious
                    </span>
                  </UcatExamActionButton>
                ) : null}
                <UcatExamActionButton
                  onClick={() => void runWithLag(() => goNext())}
                  variant="highlight"
                  icon={<ArrowRight className="h-4 w-4" />}
                  iconRight
                >
                  <span className="text-[14pt]">
                    <span className="underline">N</span>ext
                  </span>
                </UcatExamActionButton>
              </>
            ) : isInstructionsPhase ? (
              <>
                {hasPreviousInstructions ? (
                  <UcatExamActionButton
                    onClick={() => void runWithLag(() => goPrevious())}
                    icon={<ArrowLeft className="h-4 w-4" />}
                  >
                    <span className="text-[14pt]">
                      <span className="underline">P</span>revious
                    </span>
                  </UcatExamActionButton>
                ) : null}
                <UcatExamActionButton
                  onClick={() => void runWithLag(() => goNext())}
                  variant="highlight"
                  icon={<ArrowRight className="h-4 w-4" />}
                  iconRight
                >
                  <span className="text-[14pt]">
                    <span className="underline">N</span>ext
                  </span>
                </UcatExamActionButton>
              </>
            ) : isPracticeCompletePhase ? null : (
              <>
                {hasPreviousQuestion &&
                !(tutorialMode && tutorialHidePrevious) ? (
                  <UcatExamActionButton
                    data-tour="question-engine-previous"
                    onClick={() => {
                      if (!allowTutorialControl("previous")) return;
                      void runWithLag(() => {
                        goPrevious();
                      });
                    }}
                    icon={<ArrowLeft className="h-4 w-4" />}
                  >
                    <span className="text-[14pt]">
                      <span className="underline">P</span>revious
                    </span>
                  </UcatExamActionButton>
                ) : null}
                {navigatorButton}
                {tutorialMode && tutorialHidePrimaryAction ? null : (
                  <UcatExamActionButton
                    data-tour="question-engine-next"
                    onClick={() =>
                      void runWithLag(() => {
                        if (isPracticeMode && isLastQuestionOfCurrentUnit) {
                          if (confirmPracticeTransitions) {
                            setShowConfirmSubmitDialog(true);
                          } else {
                            submitCurrentPracticeUnit();
                          }
                        } else if (
                          practice &&
                          reviewTiming === "atEnd" &&
                          isLastQuestion &&
                          !onNeedMoreStems
                        ) {
                          finishOrShowUnfinishedPractice();
                        } else if (tutorialMode) {
                          advanceTutorialQuestion();
                        } else {
                          goNext();
                        }
                      })
                    }
                    variant="highlight"
                    icon={<ArrowRight className="h-4 w-4" />}
                    iconRight
                  >
                    {tutorialMode && tutorialPrimaryActionLabel ? (
                      <span className="text-[14pt]">
                        {tutorialPrimaryActionLabel}
                      </span>
                    ) : isPracticeMode && isLastQuestionOfCurrentUnit ? (
                      <span className="text-[14pt]">
                        <span className="underline">S</span>ubmit
                      </span>
                    ) : practice &&
                      reviewTiming === "atEnd" &&
                      isLastQuestion &&
                      !onNeedMoreStems ? (
                      <span className="text-[14pt]">
                        {firstUnfinishedFixedPracticeIndex >= 0 ? "Next" : "Finish"}
                      </span>
                    ) : isLastQuestion &&
                      !isPracticeMode &&
                      !onNeedMoreStems &&
                      !tutorialSequential ? (
                      <span className="text-[14pt]">Submit</span>
                    ) : (
                      <span className="text-[14pt]">
                        <span className="underline">N</span>ext
                      </span>
                    )}
                  </UcatExamActionButton>
                )}
              </>
            )
          }
          overlay={overlay}
        >
          {isInstructionsPhase && currentInstructionsScreen ? (
            <InstructionsContent screen={currentInstructionsScreen} />
          ) : isPracticeCompletePhase && !showPracticeResult ? null : isPracticeCompletePhase ? (
            <div className="flex flex-col items-center justify-center gap-4 p-8 text-center">
              <p className="text-[14pt]">Practice complete.</p>
              <p className="text-[12pt] text-muted-foreground">
                {practiceMarkingResult
                  ? `${practiceCorrectCount} correct / ${questions.length} total`
                  : "You have reviewed all questions."}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Button
                  variant="outline"
                  onClick={() => (onBack ? onBack() : router.back())}
                  className="h-10 px-4"
                >
                  Back to practice
                </Button>
                {practiceSessionId ? (
                  <Link
                    href={`/progress/practice-sessions/${practiceSessionId}`}
                    data-skip-leave-warning
                    className="inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    View attempt
                  </Link>
                ) : null}
              </div>
            </div>
          ) : isLoadingMorePhase && !hasRetainedLoadingContent ? (
            <QuestionEngineLoadingContentSkeleton />
          ) : isResultsPhase ? (
            <div className="flex h-full items-center justify-center gap-3 text-[14pt]">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>Opening your attempt…</span>
            </div>
          ) : isPracticeAnswerPhase ||
            (isLoadingMorePhase && immediatePracticeReview) ? (
            state.viewingQuestionIndex != null &&
            questions[state.viewingQuestionIndex] ? (
              <ResultsQuestionViewer
                question={questions[state.viewingQuestionIndex]!}
                selectedOptionId={
                  state.selectedAnswers[
                    questions[state.viewingQuestionIndex]!.id
                  ]
                }
                correctOptionId={
                  questions[state.viewingQuestionIndex]!.correctOptionId
                }
                preloadedContent={getCachedContent(
                  questions[state.viewingQuestionIndex]!.id,
                )}
                points={
                  computeMarkingResult(
                    questions,
                    state.selectedAnswers,
                    state.placementSnapshots,
                  ).rows[state.viewingQuestionIndex!]?.points
                }
                review={
                  computeMarkingResult(
                    questions,
                    state.selectedAnswers,
                    state.placementSnapshots,
                  ).rows[state.viewingQuestionIndex!]?.review
                }
                placementSnapshot={
                  state.placementSnapshots?.[
                    questions[state.viewingQuestionIndex]!.id
                  ]
                }
              />
            ) : null
          ) : isReviewScreen ? (
            <ReviewBody
              sectionTitle={exam.title}
              incompleteCount={incompleteCount}
              rows={reviewListRows}
              flaggedIds={state.flaggedIds}
              onToggleFlag={(questionId) => {
                if (practiceFinishStatusRef.current === "idle") toggleFlagById(questionId);
              }}
              onSelectQuestion={goToReviewQuestionByGlobalIndex}
            />
          ) : currentQuestion ? (
            <QuestionContent
              question={currentQuestion}
              readOnly={tutorialQuestionLocked || practiceFinishStatus !== "idle"}
              highlightText={tutorialHighlightText}
              placementDragOnly
              placementLockedOptionIds={
                currentQuestion
                  ? tutorialLockedPlacementOptionIds[currentQuestion.id]
                  : undefined
              }
              placementCorrectOptionIds={
                currentQuestion
                  ? tutorialCorrectPlacementOptionIds[currentQuestion.id]
                  : undefined
              }
              onPlacementClickAttempt={() => {
                allowTutorialControl("placementChoice");
              }}
              selectedOptionId={state.selectedAnswers[currentQuestion.id]}
              placementSnapshot={state.placementSnapshots?.[currentQuestion.id]}
              onChangePlacementSnapshot={(snapshot) => {
                if (tutorialQuestionLocked || practiceFinishStatusRef.current !== "idle") return;
                setPlacementSnapshot(currentQuestion.id, snapshot);
                recordPlacementSnapshot(
                  currentQuestion.id,
                  snapshot,
                  flaggedCurrent,
                );
              }}
              onSelectOption={(optionId) => {
                if (tutorialQuestionLocked || practiceFinishStatusRef.current !== "idle") return;
                setAnswer(optionId);
                recordAnswer(currentQuestion.id, optionId, flaggedCurrent);
              }}
              preloadedContent={getCachedContent(currentQuestion.id)}
              showAnswerExplanations={Boolean(
                isReviewMode &&
                  (exam?.sourceType === "questions" ||
                    exam?.sourceType === "questionStem"),
              )}
            />
          ) : null}
        </UcatExamShell>
      </div>

      {state.showCalculator ? (
        <CalculatorPanel
          display={calculatorDisplay}
          onKey={calculatorOnKey}
          tutorialMode={tutorialMode}
          draggableInTutorial={tutorialCalculatorDraggable}
          onClose={() =>
            void runWithLag(() =>
              setState((current) => ({ ...current, showCalculator: false })),
            )
          }
        />
      ) : null}

      {state.showNavigator &&
      canOpenNavigator &&
      (!isFixedPracticeSession || !overlayActive) ? (
        <div className="fixed inset-0 z-50 pointer-events-none">
          <div className="absolute left-1/2 top-24 -translate-x-1/2 pointer-events-auto">
            <NavigatorPanel
              questions={
                exam?.sourceType === "mock" && state.phase === "question"
                  ? (() => {
                      const seg = getCurrentMockSegment(exam, state);
                      if (seg?.type === "questions") {
                        return questions.slice(
                          seg.questionStartIndex,
                          seg.questionEndIndex,
                        );
                      }
                      return questions;
                    })()
                  : questions
              }
              currentIndex={
                exam?.sourceType === "mock" && state.phase === "question"
                  ? (() => {
                      const seg = getCurrentMockSegment(exam, state);
                      if (seg?.type === "questions") {
                        return state.currentIndex - seg.questionStartIndex;
                      }
                      return state.currentIndex;
                    })()
                  : (state.viewingQuestionIndex ?? state.currentIndex)
              }
              flaggedIds={state.flaggedIds}
              selectedAnswers={state.selectedAnswers}
              visitedQuestionIds={state.visitedQuestionIds}
              placementSnapshots={state.placementSnapshots}
              isQuestionSelectable={
                timedPracticeStemInProgress
                  ? (index) => index === state.currentIndex
                  : undefined
              }
              selectionHint={
                timedPracticeStemInProgress
                  ? "Submit this timed stem to jump to another question."
                  : undefined
              }
              onSelect={(index: number) =>
                void runWithLag(() => {
                  const globalIndex =
                    exam?.sourceType === "mock" && state.phase === "question"
                      ? (() => {
                          const seg = getCurrentMockSegment(exam, state);
                          if (seg?.type === "questions") {
                            return seg.questionStartIndex + index;
                          }
                          return index;
                        })()
                      : index;
                  if (isFixedPracticeSession) {
                    selectFixedPracticeQuestion(globalIndex);
                  } else {
                    setQuestionByIndex(globalIndex);
                  }
                })
              }
              onClose={() =>
                void runWithLag(() =>
                  setState((current) => ({ ...current, showNavigator: false })),
                )
              }
            />
          </div>
        </div>
      ) : null}

      <PlanPickerDialogShell
        open={Boolean(practiceQuotaReached) && practiceFinishStatus === "idle"}
        onOpenChange={() => {}}
        dismissible={false}
        hideCloseButton
        title="Practice limit reached"
        description="You've used your UCAT Free practice questions for this period. Upgrade to continue this session, or finish it and review what you've completed."
        footer={
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={() => void confirmFinishPractice()}
            disabled={isFinishingPractice}
          >
            {isFinishingPractice
              ? "Finishing..."
              : "Finish session"}
          </Button>
        }
      >
        <PlanPicker
          variant="dialog"
          surfaceTheme="app"
          checkoutReturnContext="practice_session"
          visibleTiers={["unlimited"]}
          layout="horizontal"
        />
      </PlanPickerDialogShell>
    </>
  );
}
