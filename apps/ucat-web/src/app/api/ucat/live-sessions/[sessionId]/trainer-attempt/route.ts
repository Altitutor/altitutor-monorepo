import { liveSignupAccessFailure } from "@/lib/ucat/live-sessions/signup-access";
import { NextResponse } from "next/server";
import { z } from "zod";
import { waitUntil } from "@vercel/functions";
import { isUcatSkillTrainerKey, type SkillTrainerConfigSnapshot } from "@altitutor/shared";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { expireLocalSkillTrainerSession, submitLocalSkillTrainerAction } from "@/features/skill-trainer/lib/local-session";
import type { SkillTrainerAttemptState } from "@/features/skill-trainer/types/attempt";

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const trainerAction = z.discriminatedUnion("type", [
  z.object({ type: z.literal("place_word"), keyword_id: z.string(), character_index: z.number().int().nonnegative() }).strict(),
  z.object({ type: z.literal("click_occurrence"), occurrence_index: z.number().int().nonnegative() }).strict(),
  z.object({ type: z.literal("skip_concept") }).strict(),
  z.object({ type: z.literal("syllogism_answer"), answer: z.boolean() }).strict(),
  z.object({ type: z.literal("numeric_answer"), answer: z.number().finite() }).strict(),
  z.object({ type: z.literal("numpad_sequence"), sequence: z.array(z.string()).max(200) }).strict(),
]);
const input = z.discriminatedUnion("command", [
  z.object({ command: z.literal("start"), blockId: id, moduleBlockId: id.optional() }).strict(),
  z.object({ command: z.literal("submit"), blockId: id, moduleBlockId: id.optional(), expectedVersion: z.number().int().nonnegative(), action: trainerAction }).strict(),
  z.object({ command: z.literal("expire"), blockId: id, moduleBlockId: id.optional(), expectedVersion: z.number().int().nonnegative() }).strict(),
]);
type Content = { student_id: string; trainer: { id: string; key: string }; config: Omit<SkillTrainerConfigSnapshot, "trainer_key" | "streak_enabled">; items: Array<{ id: string; content: Record<string, unknown> }> };
type Client = { rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string } | null }> };

export async function POST(request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  const body = input.safeParse(await request.json().catch(() => null));
  if (!id.safeParse(sessionId).success || !body.success) return NextResponse.json({ error: "Invalid trainer request" }, { status: 400 });
  const userClient = await getSupabaseServerClient();
  const { data: { user }, error } = await userClient.auth.getUser();
  if (error || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const signupFailure = await liveSignupAccessFailure(user.id);
  if (signupFailure) return signupFailure;
  if (!supabaseAdmin) return NextResponse.json({ error: "Server not configured" }, { status: 500 });
  const admin = supabaseAdmin as unknown as Client;
  const args = { p_actor_user_id: user.id, p_session_id: sessionId, p_block_id: body.data.blockId, ...(body.data.moduleBlockId ? { p_module_block_id: body.data.moduleBlockId } : {}) };
  const nested = Boolean(body.data.moduleBlockId);
  const result = await admin.rpc(nested ? "ucat_live_student_module_trainer_content" : "ucat_live_student_trainer_content", args);
  if (result.error) return NextResponse.json({ error: "Cannot access this trainer" }, { status: result.error.code === "42501" ? 403 : 409 });
  const content = result.data as Content;
  if (!content || !isUcatSkillTrainerKey(content.trainer.key) || !content.items.length) return NextResponse.json({ error: "Trainer has no available items" }, { status: 422 });
  const config: SkillTrainerConfigSnapshot = { ...content.config, points_correct: Number(content.config.points_correct), points_wrong: Number(content.config.points_wrong), streak_multiplier_steps: content.config.streak_multiplier_steps ?? [], speed_bonus_enabled: content.config.speed_bonus_enabled ?? false, speed_bonus_max_points: Number(content.config.speed_bonus_max_points ?? 0), speed_bonus_window_seconds: Number(content.config.speed_bonus_window_seconds ?? 8), trainer_key: content.trainer.key, streak_enabled: true };
  const now = new Date();
  const initial: SkillTrainerAttemptState = {
    attempt: { id: `live-${body.data.blockId}${body.data.moduleBlockId ? `-${body.data.moduleBlockId}` : ""}`, student_id: content.student_id, skill_trainer_id: content.trainer.id, score: 0, streak_count: 0,
      item_queue_snapshot: content.items.map((item) => item.id), current_item_index: 0, current_item_started_at: now.toISOString(), progress: null,
      config_snapshot: config, ends_at: new Date(now.getTime() + config.time_limit_seconds * 1000).toISOString(), started_at: now.toISOString(),
      completed_at: null, discarded_at: null, trainer_key: content.trainer.key, version: 0 },
    currentItem: content.items[0], nextItem: content.items[1] ?? null, remainingSeconds: config.time_limit_seconds, isExpired: false, isCompleted: false,
  };
  const started = await admin.rpc(nested ? "ucat_live_student_module_trainer_start" : "ucat_live_student_trainer_start", { ...args, p_initial_state: initial });
  if (started.error || !started.data) return NextResponse.json({ error: "Could not start trainer" }, { status: 409 });
  const state = started.data as SkillTrainerAttemptState;
  if (body.data.command === "start") return NextResponse.json(state);
  if (state.attempt.version !== body.data.expectedVersion) return NextResponse.json({ error: "Trainer attempt changed" }, { status: 409 });
  const expired = Date.parse(state.attempt.ends_at) <= Date.now();
  if (body.data.command === "expire" && !expired) return NextResponse.json({ error: "Trainer timer has not expired" }, { status: 409 });
  const next = expired ? expireLocalSkillTrainerSession(state) : body.data.command === "submit" ? submitLocalSkillTrainerAction(state, content.trainer.key, body.data.action, new Map(content.items.map((item) => [item.id, item])), { completeOnQueueEnd: false }) : state;
  const version = state.attempt.version;
  const updated = { ...next, attempt: { ...next.attempt, version: version + 1 } };
  const action = body.data.command === "submit" && !expired && !state.isCompleted && state.currentItem ? body.data.action : null;
  const answered = action !== null && (
    (content.trainer.key === "find_word" && action.type === "place_word") ||
    (content.trainer.key === "find_concept" && action.type === "click_occurrence") ||
    (content.trainer.key === "quick_syllogism" && action.type === "syllogism_answer") ||
    ((content.trainer.key === "mental_maths" || content.trainer.key === "calculator_maths") && action.type === "numeric_answer") ||
    (content.trainer.key === "numpad_speed" && action.type === "numpad_sequence" && action.sequence.length > 0)
  );
  const saved = await admin.rpc(nested ? "ucat_live_student_module_trainer_save_counted" : "ucat_live_student_trainer_save_counted", { ...args, p_expected_version: version, p_state: updated, p_answered: answered });
  if (saved.error) return NextResponse.json({ error: "Trainer attempt changed" }, { status: 409 });
  const savedState = saved.data as SkillTrainerAttemptState;
  if (!state.isCompleted && savedState.isCompleted) {
    waitUntil(import("@/features/preparation/server/preparation-refresh-worker").then(({ processPendingPreparationRefreshes }) => processPendingPreparationRefreshes({ studentId: content.student_id, limit: 1 })));
  }
  return NextResponse.json(savedState);
}
