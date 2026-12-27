import { liveSignupAccessFailure } from "@/lib/ucat/live-sessions/signup-access";
import { isUnauthenticatedUserError } from "@altitutor/shared";
import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { scoreLiveMarkedAnswers, scoreLiveSet } from "@/lib/ucat/live-sessions/score-live-set";
import { maybeGrantPracticeDayDiscount } from "@/lib/ucat/practice-day-discount";
import { waitUntil } from "@vercel/functions";

const idSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const blockSchema = z.object({ blockId: idSchema }).strict();
const questionSchema = blockSchema.extend({ questionId: idSchema }).strict();
const answerSchema = questionSchema.extend({ optionId: idSchema.nullable() }).strict();
const placementSchema = blockSchema.extend({ questionId: idSchema, placements: z.record(idSchema, z.enum(["yes", "no", "most", "least"])) }).strict();
const directResponseSchema = questionSchema.extend({ response: z.discriminatedUnion("kind", [z.object({ kind: z.literal("single_select"), selectedOptionId: idSchema.nullable() }).strict(), z.object({ kind: z.literal("placement"), placements: z.record(idSchema, z.enum(["yes", "no", "most", "least"])) }).strict()]) }).strict();
type StudentRoomCommand = "ucat_live_student_finish_module" | "ucat_live_student_module_questions_current_score_input" | "ucat_live_student_module_questions_record_current_score" | "ucat_live_student_mock_current_marking" | "ucat_live_student_mock_record_current_marking" | "ucat_live_student_block_labels" | "ucat_live_student_waiting_overview" | "ucat_live_student_mock_review" | "ucat_live_student_mock_marking" | "ucat_live_student_mock_record_score" | "ucat_live_student_mock_state" | "ucat_live_student_start_mock" | "ucat_live_student_mock_transition" | "ucat_live_student_mock_response" | "ucat_live_student_mock_content" | "ucat_live_student_module_review" | "ucat_live_student_module_questions_feedback" | "ucat_live_student_module_questions_review" | "ucat_live_student_module_question_state" | "ucat_live_student_module_start_questions" | "ucat_live_student_module_questions_content" | "ucat_live_student_module_save_question_response" | "ucat_live_student_module_move_direct_question" | "ucat_live_student_module_finish_questions" | "ucat_live_student_module_questions_marking" | "ucat_live_student_module_score_questions" | "ucat_live_student_module_trainer_content" | "ucat_live_student_module_content" | "ucat_live_student_questions_current_score_input" | "ucat_live_student_questions_record_current_score" | "ucat_live_student_questions_review" | "ucat_live_student_start_questions" | "ucat_live_student_questions_content" | "ucat_live_student_save_question_response" | "ucat_live_student_move_direct_question" | "ucat_live_student_finish_questions" | "ucat_live_student_questions_marking" | "ucat_live_student_score_questions" | "ucat_live_student_state" | "ucat_live_student_start_set" | "ucat_live_student_set_content" | "ucat_live_student_save_single_choice" | "ucat_live_student_save_placement" | "ucat_live_student_move_question" | "ucat_live_student_finish_set" | "ucat_live_student_score_input" | "ucat_live_student_record_score" | "ucat_live_student_current_score_input" | "ucat_live_student_record_current_score" | "ucat_live_student_trainer_content" | "ucat_live_student_review" | "ucat_live_student_set_review";
type StudentRoomClient = {
  rpc: (name: StudentRoomCommand | "ucat_live_presence_command" | "ucat_live_reserve_presence" | "ucat_live_practice_day_candidate", args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
};

type Context = { params: Promise<{ sessionId: string; action: string }> };

function isNonblankResponse(response: z.infer<typeof directResponseSchema>["response"] | null): boolean {
  if (!response) return false;
  return response.kind === "single_select"
    ? response.selectedOptionId !== null
    : Object.keys(response.placements).length > 0;
}

async function creditSavedAnswer(admin: NonNullable<typeof supabaseAdmin>, userId: string) {
  const { data, error } = await (admin as unknown as StudentRoomClient)
    .rpc("ucat_live_practice_day_candidate", { p_actor_user_id: userId });
  if (error) throw new Error("Could not check practice-day eligibility");
  const studentId = idSchema.safeParse(data);
  if (studentId.success) await maybeGrantPracticeDayDiscount(admin, studentId.data);
}
function schedulePreparationRefresh(studentId: string) {
  waitUntil(import("@/features/preparation/server/preparation-refresh-worker").then(({ processPendingPreparationRefreshes }) => processPendingPreparationRefreshes({ studentId, limit: 1 })));
}
async function execute(request: Request, sessionId: string, action: string) {
  if (!idSchema.safeParse(sessionId).success) return NextResponse.json({ error: "Invalid live session request" }, { status: 400 });
  const commands: Record<string, StudentRoomCommand | "ucat_live_presence_command"> = {
    presence: "ucat_live_presence_command", state: "ucat_live_student_state", overview: "ucat_live_student_waiting_overview", "block-labels": "ucat_live_student_block_labels",
    "mock-review": "ucat_live_student_mock_review", "mock-finish": "ucat_live_student_mock_marking", "mock-state": "ucat_live_student_mock_state", "start-mock": "ucat_live_student_start_mock", "mock-transition": "ucat_live_student_mock_transition", "mock-response": "ucat_live_student_mock_response", "mock-content": "ucat_live_student_mock_content",
    "finish-module": "ucat_live_student_finish_module", "module-review": "ucat_live_student_module_review", "module-questions-feedback": "ucat_live_student_module_questions_feedback", "module-questions-review": "ucat_live_student_module_questions_review", "module-question-state": "ucat_live_student_module_question_state", "module-start-questions": "ucat_live_student_module_start_questions", "module-questions-content": "ucat_live_student_module_questions_content", "module-save-question-response": "ucat_live_student_module_save_question_response", "module-move-direct-question": "ucat_live_student_module_move_direct_question", "module-finish-questions": "ucat_live_student_module_finish_questions",
    "questions-review": "ucat_live_student_questions_review", "start-questions": "ucat_live_student_start_questions", "questions-content": "ucat_live_student_questions_content", "save-question-response": "ucat_live_student_save_question_response", "move-direct-question": "ucat_live_student_move_direct_question", "finish-questions": "ucat_live_student_finish_questions",
    "start-set": "ucat_live_student_start_set", "set-content": "ucat_live_student_set_content", "trainer-content": "ucat_live_student_trainer_content", "module-content": "ucat_live_student_module_content", "module-trainer-content": "ucat_live_student_module_trainer_content", review: "ucat_live_student_review", "set-review": "ucat_live_student_set_review", "save-choice": "ucat_live_student_save_single_choice", "save-placement": "ucat_live_student_save_placement", "move-question": "ucat_live_student_move_question", "finish-set": "ucat_live_student_finish_set",
  };
  const command = commands[action];
  if (!command) return NextResponse.json({ error: "Invalid live session request" }, { status: 400 });
  const userClient = await getSupabaseServerClient();
  const { data: { user }, error: userError } = await userClient.auth.getUser();
  if (userError) return NextResponse.json({ error: isUnauthenticatedUserError(userError) ? "Unauthorized" : "Could not verify student access" }, { status: isUnauthenticatedUserError(userError) ? 401 : 503 });
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const signupFailure = await liveSignupAccessFailure(user.id);
  if (signupFailure) return signupFailure;
  if (!supabaseAdmin) return NextResponse.json({ error: "Server not configured" }, { status: 500 });
  const args: Record<string, unknown> = { p_actor_user_id: user.id, p_session_id: sessionId };
  let savedAnswer = false;
  let replayableReservation = false;
  if (action === "presence") {
    const parsed = z.discriminatedUnion("action", [
      z.object({ action: z.literal("version") }).strict(),
      z.object({ action: z.literal("reserve"), revision: z.number().int().min(0).max(2147483646), requestId: z.string().uuid().optional() }).strict(),
      z.object({ action: z.enum(["enter", "refresh", "leave"]), revision: z.number().int().min(0).max(2147483647) }).strict(),
    ]).safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid presence command" }, { status: 400 });
    args.p_actor_role = "student";
    if (parsed.data.action === "reserve" && parsed.data.requestId) {
      replayableReservation = true;
      args.p_request_id = parsed.data.requestId;
    } else {
      args.p_action = parsed.data.action;
    }
    args.p_revision = "revision" in parsed.data ? parsed.data.revision : null;
  } else if (action === "finish-module") {
    const parsed = blockSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid learning module completion request" }, { status: 400 });
    args.p_block_id = parsed.data.blockId;
  } else if (action === "mock-state") {
    const parsed = blockSchema.safeParse({ blockId: new URL(request.url).searchParams.get("blockId") });
    if (!parsed.success) return NextResponse.json({ error: "Invalid live mock request" }, { status: 400 });
    args.p_block_id = parsed.data.blockId;
  } else if (action === "mock-content") {
    const params = new URL(request.url).searchParams;
    const parsed = z.object({ blockId: idSchema, segment: z.string().regex(/^(0|[1-9][0-9]*)$/).transform(Number).pipe(z.number().int().safe()) }).strict().safeParse({ blockId: params.get("blockId"), segment: params.get("segment") });
    if (!parsed.success) return NextResponse.json({ error: "Invalid live mock request" }, { status: 400 });
    args.p_block_id = parsed.data.blockId;
    args.p_expected_segment = parsed.data.segment;
  } else if (action === "start-mock" || action === "mock-finish" || action === "mock-transition" || action === "mock-response") {
    const body: unknown = await request.json().catch(() => null);
    if (action === "start-mock" || action === "mock-finish") {
      const parsed = blockSchema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: "Invalid live mock request" }, { status: 400 });
      args.p_block_id = parsed.data.blockId;
    } else if (action === "mock-transition") {
      const parsed = blockSchema.extend({ expectedSegment: z.number().int().min(0).nullable(), advance: z.boolean() }).strict().safeParse(body);
      if (!parsed.success || (parsed.data.advance && parsed.data.expectedSegment === null)) return NextResponse.json({ error: "Invalid live mock request" }, { status: 400 });
      args.p_block_id = parsed.data.blockId;
      args.p_expected_segment = parsed.data.expectedSegment;
      args.p_advance = parsed.data.advance;
    } else {
      const parsed = directResponseSchema.extend({ segment: z.number().int().min(0), response: directResponseSchema.shape.response.nullable() }).strict().safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: "Invalid live mock response" }, { status: 400 });
      args.p_block_id = parsed.data.blockId;
      args.p_expected_segment = parsed.data.segment;
      args.p_question_id = parsed.data.questionId;
      args.p_response = parsed.data.response;
      savedAnswer = isNonblankResponse(parsed.data.response);
    }
  } else if (action === "mock-review" || action === "set-content" || action === "trainer-content" || action === "module-content" || action === "module-trainer-content" || action === "module-questions-content" || action === "module-question-state" || (action === "module-questions-review" || action === "module-questions-feedback") || action === "set-review" || action === "questions-content" || action === "questions-review") {
    const block = blockSchema.safeParse({ blockId: new URL(request.url).searchParams.get("blockId") });
    if (!block.success) return NextResponse.json({ error: "Invalid live set request" }, { status: 400 });
    args.p_block_id = block.data.blockId;
    if (action === "module-trainer-content" || action === "module-questions-content" || action === "module-question-state" || (action === "module-questions-review" || action === "module-questions-feedback")) {
      const moduleBlockId = idSchema.safeParse(new URL(request.url).searchParams.get("moduleBlockId"));
      if (!moduleBlockId.success) return NextResponse.json({ error: "Invalid live trainer request" }, { status: 400 });
      args.p_module_block_id = moduleBlockId.data;
    }
  } else if (action === "start-set" || action === "save-choice" || action === "save-placement" || action === "move-question" || action === "finish-set" || action === "start-questions" || action === "save-question-response" || action === "move-direct-question" || action === "finish-questions" || action === "module-start-questions" || action === "module-save-question-response" || action === "module-move-direct-question" || action === "module-finish-questions") {
    const body: unknown = await request.json().catch(() => null);
    const nested = action.startsWith("module-");
    const nestedBody = nested && typeof body === "object" && body !== null && !Array.isArray(body) ? { ...body } as Record<string, unknown> : null;
    if (nested) {
      const moduleBlockId = idSchema.safeParse(nestedBody?.moduleBlockId);
      if (!moduleBlockId.success || !nestedBody) return NextResponse.json({ error: "Invalid live lesson question request" }, { status: 400 });
      args.p_module_block_id = moduleBlockId.data;
      delete nestedBody.moduleBlockId;
    }
    const commandBody = nestedBody ?? body;
    if (action === "start-set" || action === "finish-set" || action === "start-questions" || action === "finish-questions" || action === "module-start-questions" || action === "module-finish-questions") {
      const block = blockSchema.safeParse(commandBody);
      if (!block.success) return NextResponse.json({ error: "Invalid live set request" }, { status: 400 });
      args.p_block_id = block.data.blockId;
    } else if (action === "save-question-response" || action === "module-save-question-response") {
      const answer = directResponseSchema.safeParse(commandBody);
      if (!answer.success) return NextResponse.json({ error: "Invalid live question response" }, { status: 400 });
      args.p_block_id = answer.data.blockId;
      args.p_question_id = answer.data.questionId;
      args.p_response = answer.data.response;
      savedAnswer = isNonblankResponse(answer.data.response);
    } else if (action === "move-question" || action === "move-direct-question" || action === "module-move-direct-question") {
      const question = questionSchema.safeParse(commandBody);
      if (!question.success) return NextResponse.json({ error: "Invalid live set question" }, { status: 400 });
      args.p_block_id = question.data.blockId;
      args.p_question_id = question.data.questionId;
    } else if (action === "save-placement") {
      const answer = placementSchema.safeParse(body);
      if (!answer.success) return NextResponse.json({ error: "Invalid live set response" }, { status: 400 });
      args.p_block_id = answer.data.blockId;
      args.p_question_id = answer.data.questionId;
      args.p_placements = answer.data.placements;
      savedAnswer = Object.keys(answer.data.placements).length > 0;
    } else {
      const answer = answerSchema.safeParse(body);
      if (!answer.success) return NextResponse.json({ error: "Invalid live set response" }, { status: 400 });
      args.p_block_id = answer.data.blockId;
      args.p_question_id = answer.data.questionId;
      args.p_option_id = answer.data.optionId;
      savedAnswer = answer.data.optionId !== null;
    }
  }
  const { data, error } = await (supabaseAdmin as unknown as StudentRoomClient)
    .rpc(replayableReservation ? "ucat_live_reserve_presence" : command, args);
  if (error) {
    const status = error.code === "42501" ? 403 : error.code === "PT409" ? 409 : error.code === "22023" ? 400 : 500;
    return NextResponse.json({ error: status === 500 ? "Could not access live session" : error.message ?? "Could not access live session" }, { status });
  }
  if (savedAnswer && process.env.STRIPE_SECRET_KEY) {
    waitUntil(creditSavedAnswer(supabaseAdmin, user.id).catch(() => {
      console.error("Could not check practice-day credit for a saved live answer");
    }));
  }
  if (action === "mock-finish") {
    const input = z.object({ student_id: idSchema, marking_snapshot: z.array(z.object({ set_id: idSchema }).passthrough()), responses: z.record(idSchema, z.record(z.string(), z.unknown())), segments: z.array(z.object({ type: z.string(), set_id: idSchema.optional(), section_number: z.number().int().optional() }).passthrough()) }).safeParse(data);
    if (!input.success) return NextResponse.json({ error: "Could not score live mock" }, { status: 500 });
    try {
      const sections = input.data.segments.filter((segment) => segment.type === "questions").map((segment) => {
        if (!segment.set_id) throw new Error("Mock section unavailable");
        const score = scoreLiveSet(input.data.marking_snapshot.filter((question) => question.set_id === segment.set_id), input.data.responses[segment.set_id] ?? {});
        return { set_id: segment.set_id, section_number: segment.section_number, score: score.score, total: score.total, scaled_score: score.scaledScore, scoring_model_version: score.scoringModelVersion, question_scores: score.questionScores };
      });
      const recorded = await (supabaseAdmin as unknown as StudentRoomClient).rpc("ucat_live_student_mock_record_score", { ...args, p_sections: sections });
      if (recorded.error) throw new Error(recorded.error.message ?? "Could not record live mock score");
      schedulePreparationRefresh(input.data.student_id);
      await maybeGrantPracticeDayDiscount(supabaseAdmin, input.data.student_id);
      const scoredSections = sections.filter((section) => section.section_number !== 4);
      return NextResponse.json({ score: scoredSections.reduce((sum, section) => sum + section.score, 0), total: scoredSections.reduce((sum, section) => sum + section.total, 0) }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (error) {
      console.error("Could not score live mock:", error instanceof Error ? error.message : "unknown error");
      return NextResponse.json({ error: "Could not score live mock" }, { status: 500 });
    }
  }
  if (action === "mock-response" && args.p_response !== null) {
    const admin = supabaseAdmin as unknown as StudentRoomClient;
    const scoreArgs = { p_actor_user_id: user.id, p_session_id: sessionId, p_block_id: args.p_block_id };
    try {
      const input = await admin.rpc("ucat_live_student_mock_current_marking", scoreArgs);
      const parsed = z.object({ marking_snapshot: z.array(z.object({ set_id: idSchema }).passthrough()), responses: z.record(idSchema, z.record(idSchema, z.unknown())) }).parse(input.data);
      if (input.error) throw new Error("Live mock marking unavailable");
      const setIds = new Set(parsed.marking_snapshot.map((question) => question.set_id));
      if (Object.keys(parsed.responses).some((setId) => !setIds.has(setId))) throw new Error("Unexpected mock section");
      const outcomes = Object.fromEntries([...setIds].map((setId) => [setId, scoreLiveMarkedAnswers(parsed.marking_snapshot.filter((question) => question.set_id === setId), parsed.responses[setId] ?? {})]));
      const saved = await admin.rpc("ucat_live_student_mock_record_current_marking", { ...scoreArgs, p_responses: parsed.responses, p_outcomes: outcomes });
      if (saved.error) throw new Error("Could not record live mock marking");
    } catch { console.error("Could not update current live mock marking"); }
  }
  const pendingState = action === "state" ? z.object({ active_block_id: idSchema, current_attempt: z.object({ score_pending: z.literal(true), direct_questions: z.boolean().optional() }) }).safeParse(data) : null;
  if (action === "save-choice" || action === "save-placement" || action === "save-question-response" || action === "module-save-question-response" || action === "module-question-state" || pendingState?.success) {
    const admin = supabaseAdmin as unknown as StudentRoomClient;
    const nested = action === "module-save-question-response" || action === "module-question-state";
    const direct = action === "save-question-response" || Boolean(pendingState?.success && pendingState.data.current_attempt.direct_questions);
    const scoreArgs = { p_actor_user_id: user.id, p_session_id: sessionId, p_block_id: pendingState?.success ? pendingState.data.active_block_id : args.p_block_id, ...(nested ? { p_module_block_id: args.p_module_block_id } : {}) };
    try {
      const input = await admin.rpc(nested ? "ucat_live_student_module_questions_current_score_input" : direct ? "ucat_live_student_questions_current_score_input" : "ucat_live_student_current_score_input", scoreArgs);
      if (input.error?.code !== "PT409" && input.error?.code !== "42501") {
        if (input.error || !input.data || typeof input.data !== "object" || !("marking_snapshot" in input.data) || !("responses" in input.data)) throw new Error("Current score input unavailable");
        const score = scoreLiveSet(input.data.marking_snapshot, input.data.responses);
        const saved = await admin.rpc(nested ? "ucat_live_student_module_questions_record_current_score" : direct ? "ucat_live_student_questions_record_current_score" : "ucat_live_student_record_current_score", { ...scoreArgs, p_responses: input.data.responses, p_score: score.score, p_correct_count: score.correctCount });
        if (saved.error) throw new Error("Current score could not be recorded");
      }
    } catch { console.error(nested ? "Could not update the current Lesson question score" : direct ? "Could not update the current live question score" : "Could not update the current live set score"); }
  }
  if (action === "finish-questions" || action === "module-finish-questions") {
    const admin = supabaseAdmin as unknown as StudentRoomClient;
    const nested = action === "module-finish-questions";
    const input = await admin.rpc(nested ? "ucat_live_student_module_questions_marking" : "ucat_live_student_questions_marking", args);
    if (input.error || !input.data || typeof input.data !== "object" || !("marking_snapshot" in input.data) || !("responses" in input.data) || !("student_id" in input.data) || !idSchema.safeParse(input.data.student_id).success) {
      return NextResponse.json({ error: "Could not score live questions" }, { status: 500 });
    }
    try {
      const score = scoreLiveSet(input.data.marking_snapshot, input.data.responses);
      const recorded = await admin.rpc(nested ? "ucat_live_student_module_score_questions" : "ucat_live_student_score_questions", { ...args, p_score: score.score, p_total: score.total, p_question_scores: score.questionScores });
      if (recorded.error) return NextResponse.json({ error: "Could not record live question score" }, { status: 500 });
      const studentId = idSchema.parse(input.data.student_id);
      schedulePreparationRefresh(studentId);
      await maybeGrantPracticeDayDiscount(supabaseAdmin, studentId);
      return NextResponse.json(recorded.data);
    } catch {
      return NextResponse.json({ error: "Could not score live questions" }, { status: 500 });
    }
  }
  if (action === "finish-set") {
    const admin = supabaseAdmin as unknown as StudentRoomClient;
    const input = await admin.rpc("ucat_live_student_score_input", args);
    if (input.error || !input.data || typeof input.data !== "object" || !("marking_snapshot" in input.data) || !("responses" in input.data) || !("student_id" in input.data) || !idSchema.safeParse(input.data.student_id).success) {
      return NextResponse.json({ error: "Could not score live set" }, { status: 500 });
    }
    try {
      const score = scoreLiveSet(input.data.marking_snapshot, input.data.responses);
      const recorded = await admin.rpc("ucat_live_student_record_score", { ...args, p_score: score.score, p_total: score.total, p_question_scores: score.questionScores, p_scaled_score: score.scaledScore, p_scoring_model_version: score.scoringModelVersion });
      if (recorded.error) return NextResponse.json({ error: "Could not record live score" }, { status: 500 });
      const studentId = idSchema.parse(input.data.student_id);
      schedulePreparationRefresh(studentId);
      await maybeGrantPracticeDayDiscount(supabaseAdmin, studentId);
      return NextResponse.json(recorded.data);
    } catch {
      return NextResponse.json({ error: "Could not score live set" }, { status: 500 });
    }
  }
  if (action === "trainer-content" || action === "module-trainer-content") {
    const trainerContent = z.object({ trainer: z.object({ key: z.string(), name: z.string() }), items: z.array(z.unknown()) }).safeParse(data);
    if (!trainerContent.success) return NextResponse.json({ error: "Could not load this skill trainer" }, { status: 500 });
    return NextResponse.json({ trainer: trainerContent.data.trainer, hasItems: trainerContent.data.items.length > 0 }, { headers: { "Cache-Control": "private, no-store" } });
  }
  return NextResponse.json(data, (action === "presence" || action === "block-labels" || action === "overview" || action === "mock-review" || action === "mock-state" || action === "mock-content" || action === "module-content" || action === "module-trainer-content" || action === "module-questions-content" || action === "module-question-state" || (action === "module-questions-review" || action === "module-questions-feedback") || action === "module-review") ? { headers: { "Cache-Control": "private, no-store" } } : undefined);
}

export async function GET(request: Request, { params }: Context) {
  const { sessionId, action } = await params;
  if (action !== "block-labels" && action !== "overview" && action !== "mock-review" && action !== "mock-state" && action !== "mock-content" && action !== "state" && action !== "set-content" && action !== "trainer-content" && action !== "module-content" && action !== "module-trainer-content" && action !== "module-questions-content" && action !== "module-question-state" && action !== "module-questions-review" && action !== "module-questions-feedback" && action !== "module-review" && action !== "review" && action !== "set-review" && action !== "questions-content" && action !== "questions-review") return NextResponse.json({ error: "Invalid live session request" }, { status: 400 });
  return execute(request, sessionId, action);
}
export async function POST(request: Request, { params }: Context) {
  const { sessionId, action } = await params;
  if (!["presence", "finish-module", "start-mock", "mock-finish", "mock-transition", "mock-response", "start-set", "save-choice", "save-placement", "move-question", "finish-set", "start-questions", "save-question-response", "move-direct-question", "finish-questions", "module-start-questions", "module-save-question-response", "module-move-direct-question", "module-finish-questions"].includes(action)) return NextResponse.json({ error: "Invalid live session request" }, { status: 400 });
  return execute(request, sessionId, action);
}
