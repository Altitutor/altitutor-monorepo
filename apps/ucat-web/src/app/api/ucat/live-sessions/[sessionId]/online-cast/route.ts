import { isUnauthenticatedUserError } from '@altitutor/shared';
import { NextResponse } from 'next/server';
import { onlineCastId, onlineCastSnapshot } from '@/lib/ucat/live-sessions/online-cast-contract';
import { onlineCastVideoEmbed } from '@/lib/ucat/live-sessions/online-cast-video';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { liveSignupAccessFailure } from '@/lib/ucat/live-sessions/signup-access';

const headers = { 'Cache-Control': 'private, no-store' };
type SnapshotReader = { rpc: (name: 'ucat_online_cast_student_snapshot_with_media', args: { p_actor_user_id: string; p_session_id: string }) => PromiseLike<{ data: unknown; error: { code?: string } | null }> };

export async function GET(_request: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  if (!onlineCastId.safeParse(sessionId).success) return NextResponse.json({ error: 'Invalid session' }, { status: 400, headers });
  const client = await getSupabaseServerClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error) return NextResponse.json({ error: isUnauthenticatedUserError(error) ? 'Unauthorized' : 'Could not verify student access' }, { status: isUnauthenticatedUserError(error) ? 401 : 503, headers });
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
  const signupFailure = await liveSignupAccessFailure(user.id);
  if (signupFailure) {
    signupFailure.headers.set('Cache-Control', headers['Cache-Control']);
    return signupFailure;
  }
  if (!supabaseAdmin) return NextResponse.json({ error: 'Server not configured' }, { status: 500, headers });
  const result = await (supabaseAdmin as unknown as SnapshotReader).rpc('ucat_online_cast_student_snapshot_with_media', {
    p_actor_user_id: user.id, p_session_id: sessionId,
  });
  if (result.error) return NextResponse.json({ error: 'Cast unavailable' }, { status: result.error.code === '42501' || result.error.code === 'PT409' ? 403 : 500, headers });
  const candidate = result.data && typeof result.data === 'object' && 'status' in result.data && result.data.status === 'media' && 'kind' in result.data && result.data.kind === 'video' && 'url' in result.data && typeof result.data.url === 'string'
    ? { ...result.data, url: onlineCastVideoEmbed(result.data.url) }
    : result.data;
  const parsed = onlineCastSnapshot.safeParse(candidate);
  if (!parsed.success) return NextResponse.json({ error: 'Cast unavailable' }, { status: 500, headers });
  return NextResponse.json(parsed.data, { headers });
}
