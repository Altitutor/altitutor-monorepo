import { isUnauthenticatedUserError } from "@altitutor/shared";
import { liveSignupAccessFailure } from "@/lib/ucat/live-sessions/signup-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getSupabaseServerClient } from "@/lib/supabase/server";

const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
const moduleContent = z.object({ blocks: z.array(z.object({ id, block_type: z.string(), file_id: id.nullable() })) });
type Client = { rpc: (name: "ucat_live_student_module_content", args: { p_actor_user_id: string; p_session_id: string; p_block_id: string }) => Promise<{ data: unknown; error: { code?: string } | null }> };

export async function GET(request: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  const blockId = request.nextUrl.searchParams.get("blockId");
  const moduleBlockId = request.nextUrl.searchParams.get("moduleBlockId");
  if (!id.safeParse(sessionId).success || !id.safeParse(blockId).success || !id.safeParse(moduleBlockId).success || !blockId || !moduleBlockId) {
    return NextResponse.json({ error: "Invalid live lesson file request" }, { status: 400 });
  }
  const client = await getSupabaseServerClient();
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError) return NextResponse.json({ error: isUnauthenticatedUserError(authError) ? "Unauthorized" : "Could not verify student access" }, { status: isUnauthenticatedUserError(authError) ? 401 : 503 });
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const signupFailure = await liveSignupAccessFailure(user.id);
  if (signupFailure) return signupFailure;
  if (!supabaseAdmin) return NextResponse.json({ error: "File signing is not configured" }, { status: 500 });
  const content = await (supabaseAdmin as unknown as Client).rpc("ucat_live_student_module_content", { p_actor_user_id: user.id, p_session_id: sessionId, p_block_id: blockId });
  if (content.error) return NextResponse.json({ error: "Cannot access this live lesson" }, { status: content.error.code === "42501" ? 403 : 409 });
  const parsed = moduleContent.safeParse(content.data);
  const fileId = parsed.success ? parsed.data.blocks.find((block) => block.id === moduleBlockId && block.block_type === "file")?.file_id : null;
  if (!fileId) return NextResponse.json({ error: "File not found" }, { status: 404 });
  const { data: file, error: fileError } = await supabaseAdmin.from("files").select("bucket, storage_path, filename").eq("id", fileId).maybeSingle();
  if (fileError || !file?.bucket || !file.storage_path) return NextResponse.json({ error: "File not found" }, { status: 404 });
  const download = request.nextUrl.searchParams.get("download") === "1";
  const { data: signed, error: signedError } = await supabaseAdmin.storage.from(file.bucket).createSignedUrl(file.storage_path, 60, download ? { download: file.filename ?? true } : undefined);
  if (signedError || !signed?.signedUrl) return NextResponse.json({ error: "Could not open this file" }, { status: 500 });
  const response = NextResponse.redirect(signed.signedUrl);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
