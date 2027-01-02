import { isUnauthenticatedUserError } from "@altitutor/shared";
import { liveSignupAccessFailure } from "@/lib/ucat/live-sessions/signup-access";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

const idSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const requestSchema = z.object({ sessionId: idSchema, generation: z.number().int().positive().safe() }).strict();
const projectionSchema = z.object({ stem: z.string(), prompt: z.string(), options: z.array(z.string()), stemRich: z.unknown().optional(), promptRich: z.unknown().optional(), optionsRich: z.array(z.unknown()).optional() }).strict();
const beginSchema = z.object({ sessionId: idSchema, blockId: idSchema, questionId: idSchema }).strict();

type CastBeginner = { rpc: (name: "ucat_live_cast_begin", args: { p_actor_user_id: string; p_session_id: string; p_block_id: string; p_question_id: string }) => PromiseLike<{ data: unknown; error: { code?: string } | null }> };
type CastReader = { rpc: (name: "ucat_live_cast_projection", args: { p_actor_user_id: string; p_session_id: string; p_generation: number }) => PromiseLike<{ data: unknown; error: { code?: string } | null }> };

export async function beginLiveCast(input: unknown) {
  const parsed = beginSchema.safeParse(input);
  if (!parsed.success) return NextResponse.json({ error: "Invalid cast request" }, { status: 400 });
  const client = await getSupabaseServerClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error) return NextResponse.json({ error: isUnauthenticatedUserError(error) ? "Unauthorized" : "Could not verify student access" }, { status: isUnauthenticatedUserError(error) ? 401 : 503 });
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!supabaseAdmin) return NextResponse.json({ error: "Server not configured" }, { status: 500 });
  const result = await (supabaseAdmin as unknown as CastBeginner).rpc("ucat_live_cast_begin", {
    p_actor_user_id: user.id,
    p_session_id: parsed.data.sessionId,
    p_block_id: parsed.data.blockId,
    p_question_id: parsed.data.questionId,
  });
  if (result.error) return NextResponse.json({ error: "Cast unavailable" }, { status: result.error.code === "42501" ? 403 : result.error.code === "PT409" ? 409 : 500, headers: { "Cache-Control": "private, no-store" } });
  const generation = z.number().int().positive().safe().safeParse(result.data);
  if (!generation.success) return NextResponse.json({ error: "Cast unavailable" }, { status: 500, headers: { "Cache-Control": "private, no-store" } });
  return NextResponse.json({ generation: generation.data }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function readLiveCastProjection(input: unknown) {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return NextResponse.json({ error: "Invalid cast request" }, { status: 400 });
  const client = await getSupabaseServerClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error) return NextResponse.json({ error: isUnauthenticatedUserError(error) ? "Unauthorized" : "Could not verify student access" }, { status: isUnauthenticatedUserError(error) ? 401 : 503 });
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const signupFailure = await liveSignupAccessFailure(user.id);
  if (signupFailure) return signupFailure;
  if (!supabaseAdmin) return NextResponse.json({ error: "Server not configured" }, { status: 500 });
  const result = await (supabaseAdmin as unknown as CastReader).rpc("ucat_live_cast_projection", {
    p_actor_user_id: user.id,
    p_session_id: parsed.data.sessionId,
    p_generation: parsed.data.generation,
  });
  if (result.error) return NextResponse.json({ error: "Cast unavailable" }, { status: result.error.code === "42501" ? 403 : result.error.code === "PT409" ? 409 : 500, headers: { "Cache-Control": "private, no-store" } });
  const projection = projectionSchema.safeParse(result.data);
  if (!projection.success) return NextResponse.json({ error: "Cast unavailable" }, { status: 500, headers: { "Cache-Control": "private, no-store" } });
  return NextResponse.json(projection.data, { headers: { "Cache-Control": "private, no-store" } });
}
