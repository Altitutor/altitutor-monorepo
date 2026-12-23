import { isUnauthenticatedUserError } from '@altitutor/shared';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { onlineCastId } from '@/lib/ucat/live-sessions/online-cast-id';
import { liveSignupAccessFailure } from '@/lib/ucat/live-sessions/signup-access';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getSupabaseServerClient } from '@/lib/supabase/server';

const headers = { 'Cache-Control': 'private, no-store' };
const fileSchema = z.object({ kind: z.literal('file'), bucket: z.string().min(1), path: z.string().min(1), filename: z.string().nullable() }).strict();
type MediaReader = { rpc: (name: 'ucat_online_cast_student_media', args: { p_actor_user_id: string; p_session_id: string; p_generation: number }) => PromiseLike<{ data: unknown; error: { code?: string } | null }> };

export async function GET(request: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  const generationText = request.nextUrl.searchParams.get('generation');
  const generation = generationText && /^[1-9][0-9]*$/.test(generationText) ? Number(generationText) : 0;
  if (!onlineCastId.safeParse(sessionId).success || !Number.isSafeInteger(generation) || generation < 1) return NextResponse.json({ error: 'Invalid cast file request' }, { status: 400, headers });
  const client = await getSupabaseServerClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error) return NextResponse.json({ error: isUnauthenticatedUserError(error) ? 'Unauthorized' : 'Could not verify student access' }, { status: isUnauthenticatedUserError(error) ? 401 : 503, headers });
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
  const signupFailure = await liveSignupAccessFailure(user.id);
  if (signupFailure) { signupFailure.headers.set('Cache-Control', headers['Cache-Control']); return signupFailure; }
  if (!supabaseAdmin) return NextResponse.json({ error: 'File unavailable' }, { status: 500, headers });
  const reader = supabaseAdmin as unknown as MediaReader;
  const args = { p_actor_user_id: user.id, p_session_id: sessionId, p_generation: generation };
  const first = await reader.rpc('ucat_online_cast_student_media', args);
  const file = first.error ? null : fileSchema.safeParse(first.data);
  if (!file?.success) return NextResponse.json({ error: 'File unavailable' }, { status: 403, headers });
  const signed = await supabaseAdmin.storage.from(file.data.bucket).createSignedUrl(file.data.path, 60);
  if (signed.error || !signed.data?.signedUrl) return NextResponse.json({ error: 'File unavailable' }, { status: 500, headers });
  const second = await reader.rpc('ucat_online_cast_student_media', args);
  const current = second.error ? null : fileSchema.safeParse(second.data);
  if (!current?.success || current.data.bucket !== file.data.bucket || current.data.path !== file.data.path || current.data.filename !== file.data.filename) {
    return NextResponse.json({ error: 'File unavailable' }, { status: 403, headers });
  }
  return NextResponse.redirect(signed.data.signedUrl, { headers });
}
