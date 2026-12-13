import { captureApiError } from '@/lib/sentry/capture-api-error';
import { NextResponse } from 'next/server';
import { createDefaultContentBlock, type Json, type Tables } from '@altitutor/shared';
import { requireFilesWorkspace } from '@/features/files-workspace/server/access';
import { z } from 'zod';

const createFormInput = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(160),
  folderId: z.uuid().nullable(),
});

export async function GET() {
  const auth = await requireFilesWorkspace();
  if ('response' in auth) return auth.response;

  const admin = auth.db;
  const { data: forms, error } = await admin
    .from('forms')
    .select('*')
    .is('archived_at', null)
    .order('updated_at', { ascending: false });

  if (error) {
    captureApiError(error, "/api/forms");
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const formRows = (forms ?? []) as Tables<'forms'>[];
  const formIds = formRows.map((form) => form.id);
  let counts = new Map<string, number>();
  if (formIds.length) {
    const { data: responses } = await admin
      .from('form_responses')
      .select('form_id')
      .in('form_id', formIds)
      .is('deleted_at', null);
    counts = new Map<string, number>();
    for (const response of responses ?? []) {
      counts.set(response.form_id, (counts.get(response.form_id) ?? 0) + 1);
    }
  }

  return NextResponse.json({
    forms: formRows.map((form) => ({
      ...form,
      response_count: counts.get(form.id) ?? 0,
    })),
  });
}

export async function POST(request: Request) {
  const auth = await requireFilesWorkspace();
  if ('response' in auth) return auth.response;

  const parsed = createFormInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid form name or folder.' }, { status: 400 });
  const { id, name, folderId } = parsed.data;

  if (folderId) {
    const folder = await auth.db.from('notes_folders').select('id').eq('id', folderId).is('deleted_at', null).maybeSingle();
    if (folder.error) return NextResponse.json({ error: 'Could not verify the folder.' }, { status: 503 });
    if (!folder.data) return NextResponse.json({ error: 'This folder is unavailable.' }, { status: 404 });
  }

  const { data, error } = await auth.admin.from('forms').insert({
    id, name, folder_id: folderId, created_by: auth.staffId, updated_by: auth.staffId,
    draft_blocks: [createDefaultContentBlock()] as unknown as Json,
  }).select('id').single();
  if (!error) return NextResponse.json({ form: data }, { status: 201 });
  if (error.code === '23505') {
    const existing = await auth.db.from('forms').select('id,created_by,folder_id').eq('id', id).maybeSingle();
    if (existing.data?.created_by === auth.staffId && existing.data.folder_id === folderId) {
      return NextResponse.json({ form: { id } });
    }
  }
  if (error.code === '23514') return NextResponse.json({ error: 'This folder is unavailable.' }, { status: 409 });
  captureApiError(error, '/api/forms');
  return NextResponse.json({ error: 'Could not create the form.' }, { status: 503 });
}
