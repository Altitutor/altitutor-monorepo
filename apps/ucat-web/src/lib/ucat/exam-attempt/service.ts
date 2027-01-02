import type { Json } from "@altitutor/shared";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { QuestionEngineExam } from "@/features/question-engine/model/types";
import {
  examFromStoredTiming,
  resolveExamForCatchUp,
  toStoredExamTiming,
} from "@/lib/ucat/exam-attempt/load-exam-for-catch-up";
import {
  finalizeExamAttemptOnServer,
  isExamAttemptAtResults,
} from "@/lib/ucat/exam-attempt/finalize-attempt";
import { buildFinalAnswersFromEngineSnapshot } from "@/lib/ucat/exam-attempt/build-final-answers";
import { buildCatchUpPersistence } from "@/lib/ucat/exam-attempt/catch-up-persistence";
import {
  computeSegmentEndsAt,
  resolveSyncedSegmentEndsAt,
} from "@/lib/ucat/exam-attempt/timing";
import type {
  ActiveExamAttempt,
  BeginExamAttemptInput,
  ExamAttemptTimingSnapshot,
  ExamAttemptKind,
  ExamEngineSnapshot,
  QuestionActiveTimingContext,
  QuestionActiveTimingState,
  SyncExamAttemptInput,
} from "@/lib/ucat/exam-attempt/types";
import { checkQuotaForAction } from "@/lib/ucat/quota/quota-service";
import { getQuestionSetLabel } from "@/lib/ucat/exam-attempt/question-set-label";
import { PracticeSessionEndedError } from "@/lib/ucat/practice-sessions/practice-session-ended";

type AdminClient = SupabaseClient;

export type StoredExamTiming = ExamAttemptTimingSnapshot;

export type StoredExamSnapshot = {
  v: 1;
  state: ExamEngineSnapshot;
  exam: {
    sourceType: QuestionEngineExam["sourceType"];
    sourceId: string;
    practice: boolean;
    label?: string;
    exitHref?: string;
  };
  examTiming?: StoredExamTiming;
  setAttemptIdsBySetId: Record<string, string>;
  mockAttemptId: string | null;
};

type AttemptRowBase = {
  id: string;
  engine_snapshot: Json | null;
  current_segment_ends_at: string | null;
  completed_at: string | null;
};

type PersistedAttemptSnapshot = {
  inProgress: boolean;
  completed: boolean;
  stored: StoredExamSnapshot | null;
  currentSegmentEndsAt: string | null;
};

export function wrapStoredSnapshot(input: {
  state: ExamEngineSnapshot;
  exam: StoredExamSnapshot["exam"];
  examTiming?: StoredExamTiming;
  setAttemptIdsBySetId: Record<string, string>;
  mockAttemptId: string | null;
}): StoredExamSnapshot {
  return {
    v: 1,
    state: input.state,
    exam: input.exam,
    examTiming: input.examTiming,
    setAttemptIdsBySetId: input.setAttemptIdsBySetId,
    mockAttemptId: input.mockAttemptId,
  };
}

export function parseStoredSnapshot(
  value: Json | null,
): StoredExamSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const obj = value as Partial<StoredExamSnapshot>;
  if (obj.v !== 1 || !obj.state || !obj.exam) return null;
  return {
    v: 1,
    state: obj.state,
    exam: obj.exam,
    examTiming: obj.examTiming,
    setAttemptIdsBySetId: obj.setAttemptIdsBySetId ?? {},
    mockAttemptId: obj.mockAttemptId ?? null,
  };
}

function enrichStoredSnapshotForAttempt(
  kind: ExamAttemptKind,
  attemptId: string,
  resourceId: string,
  stored: StoredExamSnapshot,
): StoredExamSnapshot {
  if (kind === "set") {
    return {
      ...stored,
      setAttemptIdsBySetId: {
        ...stored.setAttemptIdsBySetId,
        [resourceId]: stored.setAttemptIdsBySetId[resourceId] ?? attemptId,
      },
    };
  }
  if (kind === "mock") {
    return {
      ...stored,
      mockAttemptId: stored.mockAttemptId ?? attemptId,
    };
  }
  return stored;
}

async function maybeFinalizeResultsAttempt(
  admin: AdminClient,
  studentId: string,
  attempt: ActiveExamAttempt,
  stored?: StoredExamSnapshot,
  options: GetActiveExamAttemptOptions = {},
): Promise<boolean> {
  if (!isExamAttemptAtResults(attempt.kind, attempt.engineSnapshot.phase)) {
    return false;
  }
  const examForFinalize = await resolveExamForCatchUp(attempt, {
    exam: options.exam,
    stored,
    readerClient: options.readerClient ?? admin,
    requireQuestionContent: true,
  });
  if (!examForFinalize) {
    throw new Error("Unable to recover exam content for finalization");
  }
  await finalizeExamAttemptOnServer(
    admin,
    studentId,
    attempt.kind,
    attempt.attemptId,
    buildFinalAnswersFromEngineSnapshot(
      examForFinalize,
      attempt.engineSnapshot,
    ),
  );
  return true;
}

function resumeHref(kind: ExamAttemptKind, attemptId: string): string {
  return kind === "practice" ? `/exam?practiceSessionId=${encodeURIComponent(attemptId)}` : "/exam";
}

async function buildResultsHref(
  _admin: AdminClient,
  kind: ExamAttemptKind,
  attemptId: string,
  _resourceId: string,
): Promise<string> {
  switch (kind) {
    case "set": {
      return `/progress/set-attempts/${attemptId}`;
    }
    case "mock":
      return `/progress/mocks/mock-attempts/${attemptId}`;
    case "practice":
      return `/progress/practice-sessions/${attemptId}`;
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

async function loadSetLabel(
  admin: AdminClient,
  questionSetId: string,
): Promise<string> {
  const { data } = await admin
    .from("question_sets")
    .select("name")
    .eq("id", questionSetId)
    .maybeSingle();
  return getQuestionSetLabel(data?.name ?? null);
}

async function loadMockLabel(
  admin: AdminClient,
  mockId: string,
): Promise<string> {
  const { data } = await admin
    .from("ucat_mocks")
    .select("name")
    .eq("id", mockId)
    .maybeSingle();
  return data?.name ?? "Mock exam";
}

async function loadPracticeLabel(
  admin: AdminClient,
  sectionKey: string,
  sectionName: string | null,
): Promise<string> {
  if (sectionName) return `Practice · ${sectionName}`;
  return `Practice · ${sectionKey}`;
}

function rowToActiveAttempt(
  kind: ExamAttemptKind,
  row: AttemptRowBase & {
    resourceId: string;
    label: string;
    wasTimed?: boolean;
    mockAttemptId?: string | null;
    practiceSessionId?: string | null;
    studyPlanTaskId?: string | null;
    resultsHref: string;
  },
  stored: StoredExamSnapshot,
): ActiveExamAttempt {
  return {
    kind,
    attemptId: row.id,
    resourceId: row.resourceId,
    label: row.label,
    resumeHref: resumeHref(kind, row.id),
    exitHref: stored.exam.exitHref,
    resultsHref: row.resultsHref,
    currentSegmentEndsAt: row.current_segment_ends_at,
    engineSnapshot: stored.state,
    mockAttemptId: stored.mockAttemptId,
    setAttemptIdsBySetId: stored.setAttemptIdsBySetId,
    practiceSessionId: row.practiceSessionId ?? null,
    wasTimed: row.wasTimed ?? false,
    examTiming: stored.examTiming,
    studyPlanTaskId: row.studyPlanTaskId ?? null,
  };
}

export type GetActiveExamAttemptOptions = {
  exam?: QuestionEngineExam | null;
  readerClient?: SupabaseClient;
  onSlotTiming?: (durationMs: number) => void;
};

export async function getActiveExamAttempt(
  admin: AdminClient,
  studentId: string,
  options?: QuestionEngineExam | null | GetActiveExamAttemptOptions,
): Promise<ActiveExamAttempt | null> {
  const resolvedOptions: GetActiveExamAttemptOptions =
    options != null &&
    typeof options === "object" &&
    ("readerClient" in options || "exam" in options || "onSlotTiming" in options)
      ? options
      : { exam: options as QuestionEngineExam | null | undefined };
  const slotClient = admin as unknown as {
    rpc: (
      functionName: "get_ucat_active_exam_attempt_slot",
      params: { p_student_id: string },
    ) => Promise<{
      data: Array<{ attempt_kind: string; attempt_id: string }> | null;
      error: { message: string } | null;
    }>;
  };
  const slotStarted = performance.now();
  const { data: activeSlots, error: activeSlotError } = await (async () => {
    try {
      return await slotClient.rpc(
        "get_ucat_active_exam_attempt_slot",
        { p_student_id: studentId },
      );
    } finally {
      try {
        resolvedOptions.onSlotTiming?.(performance.now() - slotStarted);
      } catch {
        // Diagnostic observers cannot change attempt resolution.
      }
    }
  })();
  if (activeSlotError) throw new Error(activeSlotError.message);
  const activeSlot = activeSlots?.[0] ?? null;
  if (!activeSlot) return null;

  const setRes =
    activeSlot.attempt_kind === "set"
      ? await admin
          .from("student_question_set_attempts")
          .select(
            "id, question_set_id, engine_snapshot, current_segment_ends_at, completed_at, was_timed, student_ucat_mock_attempt_id, study_plan_task_id",
          )
          .eq("id", activeSlot.attempt_id)
          .eq("student_id", studentId)
          .is("completed_at", null)
          .is("discarded_at", null)
          .is("expired_at", null)
          .not("engine_snapshot", "is", null)
          .is("student_ucat_mock_attempt_id", null)
          .order("attempted_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      : { data: null, error: null };
  const mockRes =
    activeSlot.attempt_kind === "mock"
      ? await admin
          .from("student_ucat_mock_attempts")
          .select(
            "id, ucat_mock_id, engine_snapshot, current_segment_ends_at, completed_at, was_timed, study_plan_task_id",
          )
          .eq("id", activeSlot.attempt_id)
          .eq("student_id", studentId)
          .is("completed_at", null)
          .is("discarded_at", null)
          .is("expired_at", null)
          .not("engine_snapshot", "is", null)
          .order("attempted_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      : { data: null, error: null };
  const practiceRes =
    activeSlot.attempt_kind === "practice"
      ? await admin
          .from("student_practice_sessions")
          .select(
            "id, section_key, engine_snapshot, current_segment_ends_at, completed_at, ucat_section_id, was_timed, study_plan_task_id",
          )
          .eq("id", activeSlot.attempt_id)
          .eq("student_id", studentId)
          .is("completed_at", null)
          .is("discarded_at", null)
          .is("expired_at", null)
          .not("engine_snapshot", "is", null)
          .order("started_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      : { data: null, error: null };

  if (setRes.data) {
    const parsed = parseStoredSnapshot(setRes.data.engine_snapshot);
    if (parsed) {
      const stored = enrichStoredSnapshotForAttempt(
        "set",
        setRes.data.id,
        setRes.data.question_set_id,
        parsed,
      );
      const label = await loadSetLabel(admin, setRes.data.question_set_id);
      const resultsHref = await buildResultsHref(
        admin,
        "set",
        setRes.data.id,
        setRes.data.question_set_id,
      );
      let attempt = rowToActiveAttempt(
        "set",
        {
          id: setRes.data.id,
          engine_snapshot: setRes.data.engine_snapshot,
          current_segment_ends_at: setRes.data.current_segment_ends_at,
          completed_at: setRes.data.completed_at,
          resourceId: setRes.data.question_set_id,
          label,
          wasTimed: setRes.data.was_timed,
          studyPlanTaskId: setRes.data.study_plan_task_id,
          resultsHref,
        },
        stored,
      );
      if (
        await maybeFinalizeResultsAttempt(
          admin,
          studentId,
          attempt,
          stored,
          resolvedOptions,
        )
      ) {
        return attempt;
      }
      const caughtAttempt = await maybeCatchUp(
        admin,
        studentId,
        attempt,
        stored,
        resolvedOptions,
      );
      if (!caughtAttempt) return null;
      attempt = caughtAttempt;
      if (
        await maybeFinalizeResultsAttempt(
          admin,
          studentId,
          attempt,
          stored,
          resolvedOptions,
        )
      ) {
        return attempt;
      }
      return attempt;
    }
  }

  if (mockRes.data) {
    const parsed = parseStoredSnapshot(mockRes.data.engine_snapshot);
    if (parsed) {
      const stored = enrichStoredSnapshotForAttempt(
        "mock",
        mockRes.data.id,
        mockRes.data.ucat_mock_id,
        parsed,
      );
      const label = await loadMockLabel(admin, mockRes.data.ucat_mock_id);
      const setAttempts = await admin
        .from("student_question_set_attempts")
        .select("id, question_set_id")
        .eq("student_ucat_mock_attempt_id", mockRes.data.id)
        .eq("student_id", studentId);
      const setAttemptIdsBySetId: Record<string, string> = {
        ...stored.setAttemptIdsBySetId,
      };
      for (const row of setAttempts.data ?? []) {
        if (row.question_set_id) {
          setAttemptIdsBySetId[row.question_set_id] = row.id;
        }
      }
      stored.setAttemptIdsBySetId = setAttemptIdsBySetId;
      const resultsHref = await buildResultsHref(
        admin,
        "mock",
        mockRes.data.id,
        mockRes.data.ucat_mock_id,
      );
      let attempt = rowToActiveAttempt(
        "mock",
        {
          id: mockRes.data.id,
          engine_snapshot: mockRes.data.engine_snapshot,
          current_segment_ends_at: mockRes.data.current_segment_ends_at,
          completed_at: mockRes.data.completed_at,
          resourceId: mockRes.data.ucat_mock_id,
          label,
          mockAttemptId: mockRes.data.id,
          wasTimed: mockRes.data.was_timed,
          studyPlanTaskId: mockRes.data.study_plan_task_id,
          resultsHref,
        },
        stored,
      );
      if (
        await maybeFinalizeResultsAttempt(
          admin,
          studentId,
          attempt,
          stored,
          resolvedOptions,
        )
      ) {
        return attempt;
      }
      const caughtAttempt = await maybeCatchUp(
        admin,
        studentId,
        attempt,
        stored,
        resolvedOptions,
      );
      if (!caughtAttempt) return null;
      attempt = caughtAttempt;
      if (
        await maybeFinalizeResultsAttempt(
          admin,
          studentId,
          attempt,
          stored,
          resolvedOptions,
        )
      ) {
        return attempt;
      }
      return attempt;
    }
  }

  if (practiceRes.data) {
    const parsed = parseStoredSnapshot(practiceRes.data.engine_snapshot);
    if (parsed) {
      const stored = parsed;
      const { data: section } = await admin
        .from("ucat_sections")
        .select("name")
        .eq("id", practiceRes.data.ucat_section_id)
        .maybeSingle();
      const label = await loadPracticeLabel(
        admin,
        practiceRes.data.section_key,
        section?.name ?? null,
      );
      const resultsHref = await buildResultsHref(
        admin,
        "practice",
        practiceRes.data.id,
        practiceRes.data.id,
      );
      let attempt = rowToActiveAttempt(
        "practice",
        {
          id: practiceRes.data.id,
          engine_snapshot: practiceRes.data.engine_snapshot,
          current_segment_ends_at: practiceRes.data.current_segment_ends_at,
          completed_at: practiceRes.data.completed_at,
          resourceId: practiceRes.data.id,
          label,
          practiceSessionId: practiceRes.data.id,
          wasTimed: practiceRes.data.was_timed,
          studyPlanTaskId: practiceRes.data.study_plan_task_id,
          resultsHref,
        },
        stored,
      );
      if (
        await maybeFinalizeResultsAttempt(
          admin,
          studentId,
          attempt,
          stored,
          resolvedOptions,
        )
      ) {
        return attempt;
      }
      const caughtAttempt = await maybeCatchUp(
        admin,
        studentId,
        attempt,
        stored,
        resolvedOptions,
      );
      if (!caughtAttempt) return null;
      attempt = caughtAttempt;
      if (
        await maybeFinalizeResultsAttempt(
          admin,
          studentId,
          attempt,
          stored,
          resolvedOptions,
        )
      ) {
        return attempt;
      }
      return attempt;
    }
  }

  return null;
}

async function maybeCatchUp(
  admin: AdminClient,
  studentId: string,
  attempt: ActiveExamAttempt,
  stored: StoredExamSnapshot,
  options: GetActiveExamAttemptOptions = {},
): Promise<ActiveExamAttempt | null> {
  if (!attempt.currentSegmentEndsAt) return attempt;

  const endsAtMs = new Date(attempt.currentSegmentEndsAt).getTime();
  if (endsAtMs > Date.now()) return attempt;

  const examForCatchUp = await resolveExamForCatchUp(attempt, {
    exam: options.exam,
    stored,
    readerClient: options.readerClient ?? admin,
  });
  if (!examForCatchUp) return attempt;

  const { caught, finalAnswers } = buildCatchUpPersistence(
    examForCatchUp,
    attempt.engineSnapshot,
    attempt.currentSegmentEndsAt,
    attempt.kind,
  );
  if (
    caught.state.phase === attempt.engineSnapshot.phase &&
    caught.currentSegmentEndsAt === attempt.currentSegmentEndsAt
  ) {
    return attempt;
  }
  await persistSnapshot(admin, studentId, attempt.kind, attempt.attemptId, {
    kind: attempt.kind,
    attemptId: attempt.attemptId,
    engineSnapshot: caught.state,
    currentSegmentEndsAt: caught.currentSegmentEndsAt,
    setAttemptIdsBySetId: attempt.setAttemptIdsBySetId,
    exam: {
      sourceType: examForCatchUp.sourceType,
      sourceId: examForCatchUp.sourceId,
      practice: attempt.kind === "practice",
    },
    examTiming: stored.examTiming ?? toStoredExamTiming(examForCatchUp),
    mockAttemptId: attempt.mockAttemptId,
    questionActiveTiming: null,
  });
  const updated: ActiveExamAttempt = {
    ...attempt,
    engineSnapshot: caught.state,
    currentSegmentEndsAt: caught.currentSegmentEndsAt,
  };
  if (finalAnswers) {
    await finalizeExamAttemptOnServer(
      admin,
      studentId,
      attempt.kind,
      attempt.attemptId,
      finalAnswers,
    );
    return updated;
  }
  return updated;
}

async function loadPersistedAttemptSnapshot(
  admin: AdminClient,
  studentId: string,
  kind: ExamAttemptKind,
  attemptId: string,
): Promise<PersistedAttemptSnapshot> {
  const select =
    "completed_at, discarded_at, expired_at, engine_snapshot, current_segment_ends_at";
  if (kind === "set") {
    const { data } = await admin
      .from("student_question_set_attempts")
      .select(select)
      .eq("id", attemptId)
      .eq("student_id", studentId)
      .maybeSingle();
    return toPersistedAttemptSnapshot(data);
  }
  if (kind === "mock") {
    const { data } = await admin
      .from("student_ucat_mock_attempts")
      .select(select)
      .eq("id", attemptId)
      .eq("student_id", studentId)
      .maybeSingle();
    return toPersistedAttemptSnapshot(data);
  }
  const { data, error } = await admin
    .from("student_practice_sessions")
    .select(select)
    .eq("id", attemptId)
    .eq("student_id", studentId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return toPersistedAttemptSnapshot(data);
}

function toPersistedAttemptSnapshot(
  data: {
    completed_at: string | null;
    discarded_at: string | null;
    expired_at: string | null;
    engine_snapshot: Json | null;
    current_segment_ends_at: string | null;
  } | null,
): PersistedAttemptSnapshot {
  return {
    inProgress:
      data != null &&
      data.completed_at == null &&
      data.discarded_at == null &&
      data.expired_at == null,
    completed: data?.completed_at != null,
    stored: parseStoredSnapshot(data?.engine_snapshot ?? null),
    currentSegmentEndsAt: data?.current_segment_ends_at ?? null,
  };
}

async function ignoreCompletedOrThrowPracticeEnded(
  admin: AdminClient,
  studentId: string,
  attemptId: string,
): Promise<null> {
  const latest = await loadPersistedAttemptSnapshot(
    admin,
    studentId,
    "practice",
    attemptId,
  );
  if (latest.completed) return null;
  throw new PracticeSessionEndedError();
}

function clampIntervalEnd(
  startedAt: string,
  requestedEnd: Date,
  segmentEndsAt: string | null,
): Date {
  const startedMs = new Date(startedAt).getTime();
  const segmentEndMs = segmentEndsAt ? new Date(segmentEndsAt).getTime() : null;
  const requestedMs = requestedEnd.getTime();
  const endMs =
    segmentEndMs != null ? Math.min(requestedMs, segmentEndMs) : requestedMs;
  return new Date(Math.max(startedMs, endMs));
}

function toQuestionAttemptMode(mode: QuestionActiveTimingContext["mode"]) {
  if (mode === "questionStem") return "question_stem";
  if (mode === "questions") return "question";
  return mode;
}

function isSameQuestionTimingContext(
  previous: QuestionActiveTimingState,
  current: QuestionActiveTimingContext,
): boolean {
  return (
    previous.questionId === current.questionId &&
    previous.questionSetId === current.questionSetId &&
    previous.mode === current.mode &&
    previous.wasTimed === current.wasTimed
  );
}

async function ensureMockSetAttempt(
  admin: AdminClient,
  studentId: string,
  mockAttemptId: string,
  questionSetId: string,
  wasTimed: boolean,
): Promise<string | null> {
  const { data: existing } = await admin
    .from("student_question_set_attempts")
    .select("id")
    .eq("student_id", studentId)
    .eq("student_ucat_mock_attempt_id", mockAttemptId)
    .eq("question_set_id", questionSetId)
    .order("attempted_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing?.id) return existing.id;

  const { data: inserted, error } = await admin
    .from("student_question_set_attempts")
    .insert({
      student_id: studentId,
      question_set_id: questionSetId,
      student_ucat_mock_attempt_id: mockAttemptId,
      was_timed: wasTimed,
    })
    .select("id")
    .maybeSingle();
  if (error) {
    if (error.code === "23505") {
      const { data: raced } = await admin
        .from("student_question_set_attempts")
        .select("id")
        .eq("student_id", studentId)
        .eq("student_ucat_mock_attempt_id", mockAttemptId)
        .eq("question_set_id", questionSetId)
        .order("attempted_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return raced?.id ?? null;
    }
    return null;
  }
  if (!inserted?.id) return null;
  return inserted.id;
}

async function resolveQuestionTimingSetAttemptId({
  admin,
  studentId,
  kind,
  attemptId,
  setAttemptIdsBySetId,
  context,
}: {
  admin: AdminClient;
  studentId: string;
  kind: ExamAttemptKind;
  attemptId: string;
  setAttemptIdsBySetId: Record<string, string>;
  context: QuestionActiveTimingContext;
}): Promise<string | null> {
  if (kind === "practice") return null;
  if (kind === "set") return attemptId;
  return (
    setAttemptIdsBySetId[context.questionSetId] ??
    (await ensureMockSetAttempt(
      admin,
      studentId,
      attemptId,
      context.questionSetId,
      context.wasTimed,
    ))
  );
}

async function incrementQuestionActiveTime({
  admin,
  studentId,
  kind,
  attemptId,
  setAttemptIdsBySetId,
  context,
  elapsedMilliseconds,
}: {
  admin: AdminClient;
  studentId: string;
  kind: ExamAttemptKind;
  attemptId: string;
  setAttemptIdsBySetId: Record<string, string>;
  context: QuestionActiveTimingContext;
  elapsedMilliseconds: number;
}): Promise<Record<string, string>> {
  const nextSetAttemptIds = { ...setAttemptIdsBySetId };
  const setAttemptId = await resolveQuestionTimingSetAttemptId({
    admin,
    studentId,
    kind,
    attemptId,
    setAttemptIdsBySetId: nextSetAttemptIds,
    context,
  });
  if (kind === "mock" && setAttemptId) {
    nextSetAttemptIds[context.questionSetId] = setAttemptId;
  }

  if (kind !== "practice" && !setAttemptId) {
    return nextSetAttemptIds;
  }
  const { error } = await admin.rpc("increment_ucat_question_active_time", {
    p_student_id: studentId,
    p_question_id: context.questionId,
    p_set_attempt_id: kind === "practice" ? null : setAttemptId,
    p_practice_session_id: kind === "practice" ? attemptId : null,
    p_elapsed_milliseconds: Math.max(0, Math.round(elapsedMilliseconds)),
    p_was_timed: context.wasTimed,
    p_mode: toQuestionAttemptMode(context.mode),
  });
  if (error) throw new Error(error.message);
  return nextSetAttemptIds;
}

async function applyQuestionActiveTiming({
  admin,
  studentId,
  kind,
  attemptId,
  previous,
  current,
  segmentEndsAt,
  setAttemptIdsBySetId,
}: {
  admin: AdminClient;
  studentId: string;
  kind: ExamAttemptKind;
  attemptId: string;
  previous: QuestionActiveTimingState | null | undefined;
  current: QuestionActiveTimingContext | null | undefined;
  segmentEndsAt: string | null;
  setAttemptIdsBySetId: Record<string, string>;
}): Promise<{
  activeQuestionTiming: QuestionActiveTimingState | null;
  setAttemptIdsBySetId: Record<string, string>;
}> {
  const now = new Date();
  let nextSetAttemptIds = { ...setAttemptIdsBySetId };

  if (
    previous?.questionId &&
    current?.questionId &&
    isSameQuestionTimingContext(previous, current)
  ) {
    const intervalEnd = clampIntervalEnd(
      previous.startedAt,
      now,
      previous.segmentEndsAt ?? segmentEndsAt,
    );
    const rawElapsedMilliseconds = Math.max(
      0,
      intervalEnd.getTime() - new Date(previous.startedAt).getTime(),
    );
    const elapsedMilliseconds = previous.wasTimed
      ? rawElapsedMilliseconds
      : Math.min(rawElapsedMilliseconds, 30_000);
    nextSetAttemptIds = await incrementQuestionActiveTime({
      admin,
      studentId,
      kind,
      attemptId,
      setAttemptIdsBySetId: nextSetAttemptIds,
      context: previous,
      elapsedMilliseconds,
    });
    return {
      activeQuestionTiming: {
        ...current,
        startedAt: now.toISOString(),
        segmentEndsAt,
      },
      setAttemptIdsBySetId: nextSetAttemptIds,
    };
  }

  if (previous?.questionId && previous.startedAt) {
    const intervalEnd = clampIntervalEnd(
      previous.startedAt,
      now,
      previous.segmentEndsAt ?? segmentEndsAt,
    );
    const rawElapsedMilliseconds = Math.max(
      0,
      intervalEnd.getTime() - new Date(previous.startedAt).getTime(),
    );
    const elapsedMilliseconds = previous.wasTimed
      ? rawElapsedMilliseconds
      : Math.min(rawElapsedMilliseconds, 30_000);
    nextSetAttemptIds = await incrementQuestionActiveTime({
      admin,
      studentId,
      kind,
      attemptId,
      setAttemptIdsBySetId: nextSetAttemptIds,
      context: previous,
      elapsedMilliseconds,
    });
  }

  if (!current?.questionId) {
    return {
      activeQuestionTiming: null,
      setAttemptIdsBySetId: nextSetAttemptIds,
    };
  }

  // The zero-duration upsert records first visibility for practice quota.
  nextSetAttemptIds = await incrementQuestionActiveTime({
    admin,
    studentId,
    kind,
    attemptId,
    setAttemptIdsBySetId: nextSetAttemptIds,
    context: current,
    elapsedMilliseconds: 0,
  });

  return {
    activeQuestionTiming: {
      ...current,
      startedAt: now.toISOString(),
      segmentEndsAt,
    },
    setAttemptIdsBySetId: nextSetAttemptIds,
  };
}

async function persistSnapshot(
  admin: AdminClient,
  studentId: string,
  kind: ExamAttemptKind,
  attemptId: string,
  input: SyncExamAttemptInput & {
    exam?: StoredExamSnapshot["exam"];
    examTiming?: StoredExamTiming;
    mockAttemptId?: string | null;
    persistedAttempt?: PersistedAttemptSnapshot;
  },
): Promise<Record<string, string> | null> {
  const persisted =
    input.persistedAttempt ??
    (await loadPersistedAttemptSnapshot(admin, studentId, kind, attemptId));
  if (!persisted.inProgress) {
    if (kind === "practice" && !persisted.completed) {
      throw new PracticeSessionEndedError();
    }
    return null;
  }

  let setAttemptIdsBySetId = input.setAttemptIdsBySetId ?? {};
  if (persisted.stored?.setAttemptIdsBySetId) {
    setAttemptIdsBySetId = {
      ...persisted.stored.setAttemptIdsBySetId,
      ...setAttemptIdsBySetId,
    };
  }
  let mockAttemptId = input.mockAttemptId ?? null;
  if (kind === "set" && input.exam?.sourceId) {
    setAttemptIdsBySetId = {
      ...setAttemptIdsBySetId,
      [input.exam.sourceId]:
        setAttemptIdsBySetId[input.exam.sourceId] ?? attemptId,
    };
  }
  if (kind === "mock") {
    mockAttemptId = mockAttemptId ?? attemptId;
  }
  mockAttemptId = mockAttemptId ?? persisted.stored?.mockAttemptId ?? null;

  const currentSegmentEndsAt = input.currentSegmentEndsAt;
  const nextState: ExamEngineSnapshot = { ...input.engineSnapshot };

  if ("questionActiveTiming" in input && kind !== "practice") {
    const timed = await applyQuestionActiveTiming({
      admin,
      studentId,
      kind,
      attemptId,
      previous: persisted.stored?.state.activeQuestionTiming,
      current: input.questionActiveTiming,
      segmentEndsAt: currentSegmentEndsAt,
      setAttemptIdsBySetId,
    });
    setAttemptIdsBySetId = timed.setAttemptIdsBySetId;
    nextState.activeQuestionTiming = timed.activeQuestionTiming;
  } else if ("questionActiveTiming" in input) {
    // Practice closes the prior timing interval and stores this snapshot in a
    // single database transaction below. The database replaces this marker
    // with a server-timestamped active interval.
    nextState.activeQuestionTiming = null;
  } else {
    nextState.activeQuestionTiming =
      persisted.stored?.state.activeQuestionTiming ?? null;
  }

  const stored = wrapStoredSnapshot({
    state: nextState,
    exam: {
      ...(persisted.stored?.exam ?? {
        sourceType:
          kind === "set" ? "set" : kind === "mock" ? "mock" : "questionStem",
        sourceId: attemptId,
        practice: kind === "practice",
      }),
      ...input.exam,
    },
    examTiming: persisted.stored?.examTiming ?? input.examTiming,
    setAttemptIdsBySetId,
    mockAttemptId,
  });

  const payload = {
    engine_snapshot: stored as unknown as Json,
    current_segment_ends_at: currentSegmentEndsAt,
    last_activity_at: new Date().toISOString(),
  };

  if (kind === "set") {
    const { data, error } = await admin
      .from("student_question_set_attempts")
      .update(payload)
      .eq("id", attemptId)
      .eq("student_id", studentId)
      .is("completed_at", null)
      .is("discarded_at", null)
      .is("expired_at", null)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    return setAttemptIdsBySetId;
  }
  if (kind === "mock") {
    const { data, error } = await admin
      .from("student_ucat_mock_attempts")
      .update(payload)
      .eq("id", attemptId)
      .eq("student_id", studentId)
      .is("completed_at", null)
      .is("discarded_at", null)
      .is("expired_at", null)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    return setAttemptIdsBySetId;
  }
  if ("questionActiveTiming" in input) {
    const { data, error } = await admin.rpc(
      "sync_ucat_practice_attempt_snapshot",
      {
        p_student_id: studentId,
        p_session_id: attemptId,
        p_engine_snapshot: stored as unknown as Json,
        p_current_segment_ends_at: currentSegmentEndsAt,
        p_question_active_timing: (input.questionActiveTiming ?? null) as Json,
      },
    );
    if (error) throw new Error(error.message);
    if (!data) {
      return ignoreCompletedOrThrowPracticeEnded(admin, studentId, attemptId);
    }
    return setAttemptIdsBySetId;
  }
  const { data, error } = await admin
    .from("student_practice_sessions")
    .update(payload)
    .eq("id", attemptId)
    .eq("student_id", studentId)
    .is("completed_at", null)
    .is("discarded_at", null)
    .is("expired_at", null)
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) {
    return ignoreCompletedOrThrowPracticeEnded(admin, studentId, attemptId);
  }
  return setAttemptIdsBySetId;
}

export async function checkExamAttemptConflict(
  admin: AdminClient,
  studentId: string,
  kind: ExamAttemptKind,
  resourceId: string,
): Promise<ActiveExamAttempt | null> {
  const active = await getActiveExamAttempt(admin, studentId);
  if (!active) return null;
  if (active.kind === kind && active.resourceId === resourceId) return null;
  return active;
}

async function createExamAttemptRecords(
  admin: AdminClient,
  input: {
    kind: "set" | "mock";
    studentId: string;
    attemptId: string;
    resourceId: string;
    stored: StoredExamSnapshot;
    endsAt: string | null;
    wasTimed: boolean;
    firstSetId?: string;
    firstSetAttemptId?: string | null;
    studyPlanTaskId?: string | null;
  },
): Promise<void> {
  const rpcClient = admin as unknown as {
    rpc: (
      functionName: "create_ucat_exam_attempt_records",
      params: Record<string, unknown>,
    ) => Promise<{ error: { message: string } | null }>;
  };
  const { error } = await rpcClient.rpc("create_ucat_exam_attempt_records", {
    p_attempt_kind: input.kind,
    p_student_id: input.studentId,
    p_attempt_id: input.attemptId,
    p_resource_id: input.resourceId,
    p_engine_snapshot: input.stored as unknown as Json,
    p_current_segment_ends_at: input.endsAt,
    p_was_timed: input.wasTimed,
    p_first_set_id: input.firstSetId ?? null,
    p_first_set_attempt_id: input.firstSetAttemptId ?? null,
    p_study_plan_task_id: input.studyPlanTaskId ?? null,
  });
  if (error) throw new Error(error.message);
}

export async function beginExamAttempt(
  admin: AdminClient,
  studentId: string,
  input: BeginExamAttemptInput,
  examMeta: StoredExamSnapshot["exam"],
  examTiming?: StoredExamTiming,
): Promise<{ attempt: ActiveExamAttempt; resumed: boolean }> {
  const active = await getActiveExamAttempt(admin, studentId);
  if (active?.kind === input.kind && active.resourceId === input.resourceId) {
    if (
      input.studyPlanTaskId &&
      active.studyPlanTaskId !== input.studyPlanTaskId
    ) {
      throw new Error("EXAM_ATTEMPT_IN_PROGRESS");
    }
    return { attempt: active, resumed: true };
  }
  if (active) {
    throw new Error("EXAM_ATTEMPT_IN_PROGRESS");
  }

  const endsAt = computeSegmentEndsAt(input.segmentTimeLimitSeconds);
  const attemptWasTimed = Boolean(
    input.wasTimed ||
      input.segmentTimeLimitSeconds ||
      examTiming?.setModeTiming?.setTimeLimitSeconds ||
      examTiming?.mockTimingSegments?.some(
        (segment) => (segment.timeLimitSeconds ?? 0) > 0,
      ) ||
      (examTiming?.timePerQuestionSeconds ?? 0) > 0 ||
      (examTiming?.practiceSessionTimeLimitSeconds ?? 0) > 0,
  );
  const stored = wrapStoredSnapshot({
    state: input.engineSnapshot,
    exam: examMeta,
    examTiming,
    setAttemptIdsBySetId: {},
    mockAttemptId: null,
  });

  if (input.kind === "set") {
    const quotaCheck = await checkQuotaForAction(admin, studentId, "sets", {
      questionSetId: input.resourceId,
    });
    if (!quotaCheck.allowed) {
      throw new Error(`QUOTA_EXCEEDED:${JSON.stringify(quotaCheck.payload)}`);
    }
    const attemptId = crypto.randomUUID();
    const enrichedStored = enrichStoredSnapshotForAttempt(
      "set",
      attemptId,
      input.resourceId,
      {
        ...stored,
        setAttemptIdsBySetId: { [input.resourceId]: attemptId },
      },
    );
    await createExamAttemptRecords(admin, {
      kind: "set",
      studentId,
      attemptId,
      resourceId: input.resourceId,
      stored: enrichedStored,
      endsAt,
      wasTimed: attemptWasTimed,
      studyPlanTaskId: input.studyPlanTaskId,
    });
    const { data: createdAttempt, error: createdAttemptError } = await admin
      .from("student_question_set_attempts")
      .select(
        "engine_snapshot, current_segment_ends_at, was_timed, study_plan_task_id",
      )
      .eq("id", attemptId)
      .eq("student_id", studentId)
      .single();
    if (createdAttemptError) throw new Error(createdAttemptError.message);
    const createdStored =
      parseStoredSnapshot(createdAttempt.engine_snapshot) ?? enrichedStored;
    const label =
      examMeta.label ?? (await loadSetLabel(admin, input.resourceId));
    const resultsHref = await buildResultsHref(
      admin,
      "set",
      attemptId,
      input.resourceId,
    );
    return {
      attempt: {
        kind: "set",
        attemptId,
        resourceId: input.resourceId,
        label,
        resumeHref: resumeHref("set", input.resourceId),
        exitHref: examMeta.exitHref,
        resultsHref,
        currentSegmentEndsAt: createdAttempt.current_segment_ends_at,
        engineSnapshot: createdStored.state,
        mockAttemptId: null,
        setAttemptIdsBySetId: { [input.resourceId]: attemptId },
        practiceSessionId: null,
        wasTimed: createdAttempt.was_timed,
        examTiming: createdStored.examTiming,
        studyPlanTaskId: createdAttempt.study_plan_task_id,
      },
      resumed: false,
    };
  }

  if (input.kind === "mock") {
    const quotaCheck = await checkQuotaForAction(admin, studentId, "mocks", {
      mockId: input.resourceId,
    });
    if (!quotaCheck.allowed) {
      throw new Error(`QUOTA_EXCEEDED:${JSON.stringify(quotaCheck.payload)}`);
    }
    const mockAttemptId = crypto.randomUUID();
    const firstSetAttemptId = input.questionSetIdForMockSet
      ? crypto.randomUUID()
      : null;
    const setAttemptIdsBySetId: Record<string, string> =
      input.questionSetIdForMockSet && firstSetAttemptId
        ? { [input.questionSetIdForMockSet]: firstSetAttemptId }
        : {};
    const mockStored: StoredExamSnapshot = {
      ...stored,
      mockAttemptId,
      setAttemptIdsBySetId,
    };
    await createExamAttemptRecords(admin, {
      kind: "mock",
      studentId,
      attemptId: mockAttemptId,
      resourceId: input.resourceId,
      stored: mockStored,
      endsAt,
      wasTimed: attemptWasTimed,
      firstSetId: input.questionSetIdForMockSet,
      firstSetAttemptId,
      studyPlanTaskId: input.studyPlanTaskId,
    });

    const label =
      examMeta.label ?? (await loadMockLabel(admin, input.resourceId));
    const resultsHref = await buildResultsHref(
      admin,
      "mock",
      mockAttemptId,
      input.resourceId,
    );
    return {
      attempt: {
        kind: "mock",
        attemptId: mockAttemptId,
        resourceId: input.resourceId,
        label,
        resumeHref: resumeHref("mock", input.resourceId),
        exitHref: examMeta.exitHref,
        resultsHref,
        currentSegmentEndsAt: endsAt,
        engineSnapshot: input.engineSnapshot,
        mockAttemptId,
        setAttemptIdsBySetId,
        practiceSessionId: null,
        wasTimed: attemptWasTimed,
        studyPlanTaskId: input.studyPlanTaskId ?? null,
      },
      resumed: false,
    };
  }

  const sessionId = input.practiceSessionId ?? input.resourceId;
  const { data: session, error } = await admin
    .from("student_practice_sessions")
    .update({
      engine_snapshot: stored as unknown as Json,
      current_segment_ends_at: endsAt,
      last_activity_at: new Date().toISOString(),
      was_timed: attemptWasTimed,
    })
    .eq("id", sessionId)
    .eq("student_id", studentId)
    .is("completed_at", null)
    .is("discarded_at", null)
    .is("expired_at", null)
    .select("id, section_key, ucat_section_id, study_plan_task_id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!session) throw new PracticeSessionEndedError();
  const { data: section } = await admin
    .from("ucat_sections")
    .select("name")
    .eq("id", session.ucat_section_id)
    .maybeSingle();
  const label = await loadPracticeLabel(
    admin,
    session.section_key,
    section?.name ?? null,
  );
  const resultsHref = await buildResultsHref(
    admin,
    "practice",
    session.id,
    session.id,
  );
  return {
    attempt: {
      kind: "practice",
      attemptId: session.id,
      resourceId: session.id,
      label,
      resumeHref: resumeHref("practice", session.id),
      exitHref: examMeta.exitHref,
      resultsHref,
      currentSegmentEndsAt: endsAt,
      engineSnapshot: input.engineSnapshot,
      mockAttemptId: null,
      setAttemptIdsBySetId: {},
      practiceSessionId: session.id,
      wasTimed: attemptWasTimed,
      studyPlanTaskId: session.study_plan_task_id,
    },
    resumed: false,
  };
}

export async function resumeExistingExamAttempt(
  admin: AdminClient,
  studentId: string,
  kind: ExamAttemptKind,
  resourceId: string,
  exam?: QuestionEngineExam | null,
): Promise<ActiveExamAttempt | null> {
  const active = await getActiveExamAttempt(admin, studentId, exam);
  if (!active || active.kind !== kind || active.resourceId !== resourceId) {
    return null;
  }
  return active;
}

export async function syncExamAttempt(
  admin: AdminClient,
  studentId: string,
  input: SyncExamAttemptInput,
  examMeta?: StoredExamSnapshot["exam"],
  mockAttemptId?: string | null,
  examTiming?: StoredExamTiming,
): Promise<{
  currentSegmentEndsAt: string | null;
  setAttemptIdsBySetId: Record<string, string>;
}> {
  const persisted = await loadPersistedAttemptSnapshot(
    admin,
    studentId,
    input.kind,
    input.attemptId,
  );
  const timingSnapshot =
    persisted.stored ??
    (examTiming
      ? wrapStoredSnapshot({
          state: input.engineSnapshot,
          exam:
            examMeta ??
            ({
              sourceType:
                input.kind === "set"
                  ? "set"
                  : input.kind === "mock"
                    ? "mock"
                    : "questionStem",
              sourceId: input.attemptId,
              practice: input.kind === "practice",
            } satisfies StoredExamSnapshot["exam"]),
          examTiming,
          setAttemptIdsBySetId: input.setAttemptIdsBySetId ?? {},
          mockAttemptId: mockAttemptId ?? null,
        })
      : null);
  const timingExam = timingSnapshot
    ? examFromStoredTiming(timingSnapshot)
    : null;
  const currentSegmentEndsAt = resolveSyncedSegmentEndsAt({
    exam: timingExam,
    state: input.engineSnapshot as Parameters<
      typeof resolveSyncedSegmentEndsAt
    >[0]["state"],
    persistedEndsAt: persisted.currentSegmentEndsAt,
    startSegment: input.startSegmentTimeLimitSeconds !== undefined,
  });
  const setAttemptIdsBySetId =
    (await persistSnapshot(admin, studentId, input.kind, input.attemptId, {
      ...input,
      currentSegmentEndsAt,
      exam: examMeta,
      examTiming,
      mockAttemptId,
      persistedAttempt: persisted,
    })) ??
    input.setAttemptIdsBySetId ??
    {};
  return { currentSegmentEndsAt, setAttemptIdsBySetId };
}

export async function clearExamAttemptProgress(
  admin: AdminClient,
  studentId: string,
  kind: ExamAttemptKind,
  attemptId: string,
): Promise<void> {
  const persisted = await loadPersistedAttemptSnapshot(
    admin,
    studentId,
    kind,
    attemptId,
  );
  if (persisted.inProgress && persisted.stored?.state.activeQuestionTiming) {
    await persistSnapshot(admin, studentId, kind, attemptId, {
      kind,
      attemptId,
      engineSnapshot: {
        ...persisted.stored.state,
        activeQuestionTiming: null,
      },
      currentSegmentEndsAt: persisted.currentSegmentEndsAt,
      setAttemptIdsBySetId: persisted.stored.setAttemptIdsBySetId,
      exam: persisted.stored.exam,
      examTiming: persisted.stored.examTiming,
      mockAttemptId: persisted.stored.mockAttemptId,
      questionActiveTiming: null,
    });
  }

  const payload = {
    engine_snapshot: null,
    current_segment_ends_at: null,
  };
  if (kind === "set") {
    await admin
      .from("student_question_set_attempts")
      .update(payload)
      .eq("id", attemptId)
      .eq("student_id", studentId);
    return;
  }
  if (kind === "mock") {
    await admin
      .from("student_ucat_mock_attempts")
      .update(payload)
      .eq("id", attemptId)
      .eq("student_id", studentId);
    return;
  }
  await admin
    .from("student_practice_sessions")
    .update(payload)
    .eq("id", attemptId)
    .eq("student_id", studentId);
}

export async function expireStaleExamAttempts(
  admin: AdminClient,
  studentId: string,
): Promise<number> {
  const { data, error } = await admin.rpc("expire_stale_ucat_exam_attempts", {
    p_student_id: studentId,
  });
  if (error) throw new Error(error.message);
  return typeof data === "number" ? data : 0;
}

export async function discardExamAttempt(
  admin: AdminClient,
  studentId: string,
  kind: ExamAttemptKind,
  attemptId: string,
): Promise<boolean> {
  const { data, error } = await admin.rpc("discard_ucat_exam_attempt", {
    p_student_id: studentId,
    p_attempt_kind: kind,
    p_attempt_id: attemptId,
  });
  if (error) throw new Error(error.message);
  return data === true;
}
