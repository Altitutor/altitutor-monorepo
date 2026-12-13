import { captureApiErrorResponse } from '@/lib/sentry/capture-api-error';
import { createHash, randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { openWorkspaceForm } from '@/features/forms/server/workspace-form';

const shareLink = z.object({ versionId: z.uuid(), token: z.string().regex(/^[a-zA-Z0-9_-]{32,100}$/).optional() });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await openWorkspaceForm((await params).id);
  if ('response' in access) return access.response;

  const input = shareLink.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: 'Choose a published version.' }, { status: 400 });
  const token = input.data.token ?? randomBytes(24).toString('base64url');
  const { error } = await access.admin.rpc('issue_workspace_form_link', {
    p_id: access.form.id,
    p_version_id: input.data.versionId,
    p_token_hash: createHash('sha256').update(token).digest('base64url'),
    p_staff_id: access.staffId,
    p_reuse: input.data.token !== undefined,
  });
  if (error?.code === 'PT409') return NextResponse.json({ error: error.message }, { status: 409 });
  if (error) {
    return captureApiErrorResponse(error, '/api/forms/[id]/share-link',
      NextResponse.json({ error: 'Could not create the share link.' }, { status: 503 }));
  }

  return NextResponse.json({ token });
}
