import { captureApiErrorResponse } from '@/lib/sentry/capture-api-error';
import { createHash, randomBytes } from 'crypto';
import { NextResponse } from 'next/server';
import { openWorkspaceForm } from '@/features/forms/server/workspace-form';

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('base64url');
}

export async function POST(_request: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await openWorkspaceForm(params.id);
  if ('response' in auth) return auth.response;

  const { data: form, error } = await auth.admin
    .from('forms')
    .select('id, access_type, submission_limit, latest_published_version_id')
    .eq('id', params.id)
    .eq('status', 'published')
    .is('archived_at', null)
    .maybeSingle();
  if (error) return captureApiErrorResponse(error, "/api/forms/[id]/share-link", NextResponse.json({ error: error.message }, { status: 500 }));
  if (!form?.latest_published_version_id) {
    return NextResponse.json({ error: 'Publish this form before creating a share link.' }, { status: 409 });
  }

  const token = randomBytes(24).toString('base64url');
  const { error: tokenError } = await auth.admin.from('form_tokens').insert({
    form_id: form.id,
    form_version_id: form.latest_published_version_id,
    token_hash: hashToken(token),
    access_type: form.access_type,
    submission_limit: form.submission_limit,
    created_by: auth.staffId,
  });
  if (tokenError) return captureApiErrorResponse(tokenError, "/api/forms/[id]/share-link", NextResponse.json({ error: tokenError.message }, { status: 500 }));

  return NextResponse.json({ token });
}
