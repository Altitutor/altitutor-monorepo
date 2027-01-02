import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { extractTextFromRichJson } from "@/features/question-engine/model/rich-text";
import type { JsonLike } from "@/features/question-engine/model/rich-text";
import type {
  MockAttemptRow,
  PracticeAttemptRow,
  SetAttemptRow,
} from "@altitutor/shared";

const SOURCES = ["set", "practice", "mock"] as const;
export type ProgressAttemptSource = (typeof SOURCES)[number];
export type ProgressAttemptFilter = ProgressAttemptSource | "all";
export type ProgressAttemptRow = (
  | ({ source: "set" } & SetAttemptRow)
  | ({ source: "practice" } & PracticeAttemptRow)
  | ({ source: "mock" } & MockAttemptRow)
) & {
  reviewAvailable: boolean;
  partialSession?: { answeredCount: number; activityAt: string };
};

export type ProgressAttemptsResponse = {
  attempts: ProgressAttemptRow[];
  page: number;
  pageSize: number;
  total: number;
};

type HistoryRow = {
  source: ProgressAttemptSource;
  id: string;
  section_id: string | null;
  section_name: string | null;
  resource_id: string;
  resource_name: unknown;
  unlimited: boolean;
  attempted_at: string;
  completed_at: string | null;
  activity_at: string;
  partial_live_session_id: string | null;
  partial_answered_count: number | null;
  partial_review_available: boolean | null;
  score_points: number | null;
  total_points: number | null;
  scaled_score: number | null;
  time_taken_seconds: number | null;
  time_limit_seconds: number | null;
  prescribed_pace: number | null;
  student_set_speed: number | null;
  student_exam_speed: number | null;
  was_timed: boolean;
  question_count: number | null;
  scaled_score_max: number | null;
};

type HistoryResult = {
  data: HistoryRow[] | null;
  error: { message: string } | null;
  count: number | null;
};

type AttemptReviewRow = {
  attempt_type: "practice_session" | "set_attempt" | "mock_attempt";
  attempt_id: string;
  completed_at: string | null;
};

const SECTION_LABELS: Record<number, string> = {
  1: "VR",
  2: "DM",
  3: "QR",
  4: "SJ",
};

function sectionNumberFromJson(value: unknown): number | null {
  if (!Array.isArray(value)) return null;
  const section = value[0];
  if (section == null || typeof section !== "object") return null;
  const record = section as Record<string, unknown>;
  const candidate = record.section_number ?? record.sectionNumber;
  const number = Number(candidate);
  return Number.isInteger(number) && number >= 1 && number <= 4 ? number : null;
}

type HistoryQuery = PromiseLike<HistoryResult> & {
  eq: (column: string, value: string) => HistoryQuery;
  gte: (column: string, value: string) => HistoryQuery;
  lt: (column: string, value: string) => HistoryQuery;
  not: (column: string, operator: "is", value: null) => HistoryQuery;
  order: (column: string, options: { ascending: boolean }) => HistoryQuery;
  range: (from: number, to: number) => HistoryQuery;
};

export async function GET(request: Request) {
  const url = new URL(request.url);
  const source = url.searchParams.get("source") as ProgressAttemptFilter | null;
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  const pageSize = Math.min(
    50,
    Math.max(1, Number(url.searchParams.get("pageSize")) || 10),
  );
  const sectionNumberValue = url.searchParams.get("sectionNumber");
  const sectionNumber =
    sectionNumberValue == null ? null : Number(sectionNumberValue);
  const daysValue = url.searchParams.get("days");
  const days = daysValue == null ? null : Number(daysValue);
  const completedOnly = url.searchParams.get("completedOnly") === "true";
  const exactDate = url.searchParams.get("date");
  const dateTo = url.searchParams.get("dateTo");

  if (!source || (source !== "all" && !SOURCES.includes(source))) {
    return NextResponse.json(
      { error: "Invalid attempt source" },
      { status: 400 },
    );
  }
  if (
    sectionNumber != null &&
    (!Number.isInteger(sectionNumber) || sectionNumber < 1 || sectionNumber > 4)
  ) {
    return NextResponse.json(
      { error: "Invalid section number" },
      { status: 400 },
    );
  }
  if (days != null && (!Number.isInteger(days) || days < 1 || days > 3650)) {
    return NextResponse.json({ error: "Invalid date range" }, { status: 400 });
  }
  if (exactDate != null && !/^\d{4}-\d{2}-\d{2}$/.test(exactDate)) {
    return NextResponse.json(
      { error: "Invalid attempt date" },
      { status: 400 },
    );
  }
  if (dateTo != null && !/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
    return NextResponse.json(
      { error: "Invalid attempt end date" },
      { status: 400 },
    );
  }

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError)
    return NextResponse.json({ error: "Failed to get user" }, { status: 500 });
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let sectionId: string | null = null;
  if (sectionNumber != null) {
    const sectionResult = await supabase
      .from("vstudent_ucat_sections")
      .select("id")
      .eq("section_number", sectionNumber)
      .maybeSingle();
    if (sectionResult.error)
      return NextResponse.json(
        { error: sectionResult.error.message },
        { status: 500 },
      );
    sectionId = sectionResult.data?.id ?? null;
    if (!sectionId) {
      const liveSections = supabase as unknown as {
        from: (relation: "vstudent_ucat_session_progress_sections") => {
          select: (columns: string) => {
            eq: (column: string, value: number) => {
              maybeSingle: () => Promise<{ data: { id: string } | null; error: { message: string } | null }>;
            };
          };
        };
      };
      const liveSection = await liveSections.from("vstudent_ucat_session_progress_sections")
        .select("id").eq("section_number", sectionNumber).maybeSingle();
      if (liveSection.error)
        return NextResponse.json({ error: liveSection.error.message }, { status: 500 });
      sectionId = liveSection.data?.id ?? null;
    }
    if (!sectionId)
      return NextResponse.json({
        attempts: [],
        page,
        pageSize,
        total: 0,
      } satisfies ProgressAttemptsResponse);
  }

  const dynamicSupabase = supabase as unknown as {
    from: (relation: string) => {
      select: (columns: string, options: { count: "exact" }) => HistoryQuery;
    };
  };
  let query = dynamicSupabase
    .from("vstudent_ucat_progress_attempt_activity")
    .select("*", { count: "exact" });
  if (source !== "all") query = query.eq("source", source);
  if (sectionId) query = query.eq("section_id", sectionId);
  if (completedOnly) query = query.not("completed_at", "is", null);
  if (days != null) {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days + 1);
    query = query.gte("activity_at", cutoff.toISOString());
  }
  if (exactDate != null) {
    const rangeEnd = dateTo ?? exactDate;
    const nextDate = new Date(`${rangeEnd}T00:00:00.000Z`);
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    query = query
      .gte("activity_at", `${exactDate}T00:00:00.000Z`)
      .lt("activity_at", nextDate.toISOString());
  }
  const from = (page - 1) * pageSize;
  const result = await query
    .order("activity_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, from + pageSize - 1);

  if (result.error)
    return NextResponse.json({ error: result.error.message }, { status: 500 });

  const mockAttemptIds = (result.data ?? [])
    .filter((row) => row.source === "mock" && !row.partial_live_session_id)
    .map((row) => row.id);
  const mockSetAttemptsResult =
    mockAttemptIds.length > 0
      ? await supabase
          .from("vstudent_ucat_my_set_attempts")
          .select(
            "student_ucat_mock_attempt_id, question_set_id, score_points, total_points",
          )
          .in("student_ucat_mock_attempt_id", mockAttemptIds)
      : { data: [], error: null };
  if (mockSetAttemptsResult.error) {
    return NextResponse.json(
      { error: mockSetAttemptsResult.error.message },
      { status: 500 },
    );
  }
  const mockQuestionSetIds = Array.from(
    new Set(
      (mockSetAttemptsResult.data ?? []).flatMap((attempt) => attempt.question_set_id ? [attempt.question_set_id] : []),
    ),
  );
  const questionSetsResult =
    mockQuestionSetIds.length > 0
      ? await supabase
          .from("vstudent_ucat_question_sets")
          .select("id, sections")
          .in("id", mockQuestionSetIds)
      : { data: [], error: null };
  if (questionSetsResult.error) {
    return NextResponse.json(
      { error: questionSetsResult.error.message },
      { status: 500 },
    );
  }
  const sectionNumberByQuestionSetId = new Map(
    (questionSetsResult.data ?? []).flatMap((questionSet) => {
      const sectionNumber = sectionNumberFromJson(questionSet.sections);
      return questionSet.id && sectionNumber
        ? [[questionSet.id, sectionNumber] as const]
        : [];
    }),
  );
  const rawScoreBreakdownByMockAttemptId = new Map<
    string,
    Array<{
      sectionNumber: number;
      sectionLabel: string;
      scorePoints: number;
      totalPoints: number;
    }>
  >();
  for (const setAttempt of mockSetAttemptsResult.data ?? []) {
    const mockAttemptId = setAttempt.student_ucat_mock_attempt_id;
    if (!mockAttemptId || !setAttempt.question_set_id) continue;
    const sectionNumber = sectionNumberByQuestionSetId.get(
      setAttempt.question_set_id,
    );
    if (!sectionNumber) continue;
    const breakdown = rawScoreBreakdownByMockAttemptId.get(mockAttemptId) ?? [];
    const section = breakdown.find(
      (item) => item.sectionNumber === sectionNumber,
    );
    if (section) {
      section.scorePoints += setAttempt.score_points ?? 0;
      section.totalPoints += setAttempt.total_points ?? 0;
    } else {
      breakdown.push({
        sectionNumber,
        sectionLabel: SECTION_LABELS[sectionNumber] ?? `S${sectionNumber}`,
        scorePoints: setAttempt.score_points ?? 0,
        totalPoints: setAttempt.total_points ?? 0,
      });
    }
    rawScoreBreakdownByMockAttemptId.set(mockAttemptId, breakdown);
  }
  for (const breakdown of rawScoreBreakdownByMockAttemptId.values()) {
    breakdown.sort((left, right) => left.sectionNumber - right.sectionNumber);
  }

  const attemptIds = (result.data ?? []).map((row) => row.id);
  const liveReader = supabase as unknown as {
    from: (relation: "vstudent_ucat_live_completed_attempts") => {
      select: (columns: string) => {
        in: (column: string, ids: string[]) => PromiseLike<{ data: { id: string; live_session_id: string }[] | null; error: { message: string } | null }>;
      };
    };
  };
  const liveResult = attemptIds.length ? await liveReader.from("vstudent_ucat_live_completed_attempts").select("id, live_session_id").in("id", attemptIds) : { data: [], error: null };
  if (liveResult.error) return NextResponse.json({ error: liveResult.error.message }, { status: 500 });
  const liveSessionByAttempt = new Map((liveResult.data ?? []).map((row) => [row.id, row.live_session_id]));
  const liveIds = (source: ProgressAttemptSource) => (result.data ?? [])
    .filter((row) => row.source === source && liveSessionByAttempt.has(row.id))
    .map((row) => row.id);
  const setIds = liveIds("set");
  const practiceIds = liveIds("practice");
  const mockIds = liveIds("mock");
  const liveReviews = await Promise.all([
    setIds.length ? supabase.from("vstudent_ucat_live_set_reviews").select("id").in("id", setIds) : { data: [], error: null },
    practiceIds.length ? supabase.from("vstudent_ucat_live_practice_reviews").select("id").in("id", practiceIds) : { data: [], error: null },
    mockIds.length ? supabase.from("vstudent_ucat_live_mock_reviews").select("id").in("id", mockIds) : { data: [], error: null },
  ]);
  const liveReviewError = liveReviews.find((review) => review.error)?.error;
  if (liveReviewError) return NextResponse.json({ error: liveReviewError.message }, { status: 500 });
  const availableLiveReviews = new Set(liveReviews.flatMap((review, index) =>
    (review.data ?? []).flatMap((item) => item.id ? [`${SOURCES[index]}:${item.id}`] : []),
  ));
  const reviewResult =
    attemptIds.length > 0
      ? await supabase
          .from("vstudent_ucat_attempt_reviews")
          .select("attempt_type, attempt_id, completed_at")
          .in("attempt_id", attemptIds)
      : { data: [] as AttemptReviewRow[], error: null };
  if (reviewResult.error) {
    return NextResponse.json(
      { error: reviewResult.error.message },
      { status: 500 },
    );
  }
  const reviewCompletedAtByAttempt = new Map(
    (reviewResult.data ?? []).flatMap((review) => {
      if (!review.attempt_type || !review.attempt_id) return [];
      return [
        [
          `${review.attempt_type}:${review.attempt_id}`,
          review.completed_at,
        ] as const,
      ];
    }),
  );

  const attempts = ((result.data ?? []) as unknown as HistoryRow[]).map(
    (row): ProgressAttemptRow => {
      const name =
        extractTextFromRichJson(row.resource_name as JsonLike) || null;
      const partialSession = row.partial_live_session_id && row.partial_answered_count != null
        ? { answeredCount: row.partial_answered_count, activityAt: row.activity_at }
        : undefined;
      const liveSessionId = row.partial_live_session_id ?? liveSessionByAttempt.get(row.id) ?? null;
      const reviewAvailable = partialSession
        ? row.partial_review_available === true
        : !liveSessionId || availableLiveReviews.has(`${row.source}:${row.id}`);
      const sessionDetails = { liveSessionId, ...(partialSession ? { partialSession } : {}) };
      if (row.source === "set") {
        return {
          source: "set",
          reviewAvailable,
          id: row.id,
          attemptedAt: row.attempted_at,
          completedAt: row.completed_at,
          questionSetId: row.resource_id,
          questionSetName: name,
          studentUcatMockAttemptId: null,
          ...sessionDetails,
          scorePoints: row.score_points,
          totalPoints: row.total_points,
          scaledScore: row.scaled_score,
          timeTakenSeconds: row.time_taken_seconds,
          setTimeLimitSeconds: row.time_limit_seconds,
          effectivePace: row.prescribed_pace,
          studentSetSpeed: row.student_set_speed,
          studentExamSpeed: row.student_exam_speed,
          wasTimed: row.was_timed,
          sectionId: row.section_id,
          reviewCompletedAt:
            reviewCompletedAtByAttempt.get(`set_attempt:${row.id}`) ?? null,
        };
      }
      if (row.source === "practice") {
        return {
          source: "practice",
          reviewAvailable,
          id: row.id,
          ...sessionDetails,
          attemptedAt: row.attempted_at,
          completedAt: row.completed_at,
          ucatSectionId: row.section_id ?? "",
          sectionName: row.section_name ?? "Unknown",
          scorePoints: row.score_points,
          totalPoints: row.total_points,
          questionCount: row.question_count,
          timeTakenSeconds: row.time_taken_seconds,
          unlimited: row.unlimited,
          reviewCompletedAt:
            reviewCompletedAtByAttempt.get(`practice_session:${row.id}`) ??
            null,
        };
      }
      return {
        source: "mock",
        reviewAvailable,
        id: row.id,
        ...sessionDetails,
        attemptedAt: row.attempted_at,
        completedAt: row.completed_at,
        ucatMockId: row.resource_id,
        mockName: name,
        scorePoints: row.score_points,
        totalPoints: row.total_points,
        rawScoreBreakdown: rawScoreBreakdownByMockAttemptId.get(row.id) ?? [],
        scaledScore: row.scaled_score,
        scaledScoreMax: row.scaled_score_max,
        timeTakenSeconds: row.time_taken_seconds,
        setTimeLimitSeconds: row.time_limit_seconds,
        studentSetSpeed: null,
        studentExamSpeed: row.student_exam_speed,
        wasTimed: row.was_timed,
        reviewCompletedAt:
          reviewCompletedAtByAttempt.get(`mock_attempt:${row.id}`) ?? null,
      };
    },
  );

  return NextResponse.json({
    attempts,
    page,
    pageSize,
    total: result.count ?? 0,
  } satisfies ProgressAttemptsResponse);
}
