import { z } from 'zod';
import { requireDatabaseAccess } from '@/features/workspace-databases/server/access';
import { formResponsesPageSize, formResponseValues, type FormResponseTable } from '@/features/workspace-databases/form-responses';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const offset = Number(new URL(request.url).searchParams.get('offset') ?? '0');
  if (!z.uuid().safeParse(id).success || !Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) {
    return Response.json({ error: 'Invalid form or page.' }, { status: 400 });
  }

  const access = await requireDatabaseAccess();
  if ('response' in access) return access.response;
  const { db } = access;
  const { data: allowed, error: accessError } = await db.rpc('is_adminstaff_active');
  if (accessError) return Response.json({ error: 'Could not check access.' }, { status: 503 });
  if (!allowed) return Response.json({ error: 'AdminStaff access is required.' }, { status: 403 });

  const form = await db.from('forms').select('id,name').eq('id', id).not('latest_published_version_id', 'is', null).maybeSingle();
  if (form.error) return Response.json({ error: 'Could not open the form.' }, { status: 503 });
  if (!form.data) return Response.json({ error: 'This published form is unavailable.' }, { status: 404 });

  const [columns, responses] = await Promise.all([
    db.rpc('workspace_form_response_columns', { p_form_id: id }),
    db.from('form_responses').select(
      'id,submitted_at,response_json,form_response_answers(question_id,choice_value,choice_values,choice_label_snapshot)',
    ).eq('form_id', id).is('deleted_at', null).order('submitted_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + formResponsesPageSize),
  ]);
  if (columns.error || responses.error) {
    return Response.json({ error: 'Could not load form responses.' }, { status: 503 });
  }

  return Response.json({
    id: form.data.id,
    title: `${form.data.name} responses`,
    columns: columns.data,
    rows: responses.data.slice(0, formResponsesPageSize).map((row) => ({
      id: row.id,
      submittedAt: row.submitted_at,
      cells: formResponseValues(row.response_json, row.form_response_answers),
    })),
    hasMore: responses.data.length > formResponsesPageSize,
  } satisfies FormResponseTable);
}
