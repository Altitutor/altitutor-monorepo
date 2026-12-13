import type { QueryData } from '@supabase/supabase-js';
import { z } from 'zod';
import { requireDatabaseAccess } from '@/features/workspace-databases/server/access';
import {
  formResponseQuestionLabels, formResponsesPageSize, formResponseValues, type FormResponseRow, type FormResponseTable,
} from '@/features/workspace-databases/form-responses';

const uuid = z.uuid();
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const responseId = searchParams.get('responseId');
  const before = searchParams.get('before');
  const beforeId = searchParams.get('beforeId');
  if (!uuid.safeParse(id).success || (responseId !== null && !uuid.safeParse(responseId).success)
    || ((before !== null || beforeId !== null) && (!before || !timestamp.test(before)
      || Number.isNaN(Date.parse(before)) || !uuid.safeParse(beforeId).success || responseId !== null))) {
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

  const responsesQuery = db.from('form_responses').select(
    'id,submitted_at,response_json,form_versions(version_number,blocks),form_response_answers(question_id,question_label_snapshot,choice_value,choice_values,choice_label_snapshot)',
  ).eq('form_id', id).is('deleted_at', null);
  function toResponseRow(row: QueryData<typeof responsesQuery>[number]): FormResponseRow {
    return {
      id: row.id,
      submittedAt: row.submitted_at,
      version: row.form_versions?.version_number ?? null,
      labels: formResponseQuestionLabels(row.form_versions?.blocks ?? null, row.form_response_answers),
      cells: formResponseValues(row.response_json, row.form_response_answers),
    };
  }

  if (responseId) {
    const result = await responsesQuery.eq('id', responseId).maybeSingle();
    if (result.error) return Response.json({ error: 'Could not load this response.' }, { status: 503 });
    return Response.json(result.data ? toResponseRow(result.data) : null);
  }

  if (before && beforeId) {
    responsesQuery.or(`submitted_at.lt.${before},and(submitted_at.eq.${before},id.lt.${beforeId})`);
  }
  const [columns, responses] = await Promise.all([
    db.rpc('workspace_form_response_columns', { p_form_id: id }),
    responsesQuery.order('submitted_at', { ascending: false }).order('id', { ascending: false }).limit(formResponsesPageSize + 1),
  ]);
  if (columns.error || responses.error) {
    return Response.json({ error: 'Could not load form responses.' }, { status: 503 });
  }

  const last = responses.data.length > formResponsesPageSize ? responses.data[formResponsesPageSize - 1] : null;
  return Response.json({
    id: form.data.id,
    title: `${form.data.name} responses`,
    columns: columns.data,
    rows: responses.data.slice(0, formResponsesPageSize).map(toResponseRow),
    nextCursor: last ? { id: last.id, submittedAt: last.submitted_at } : null,
  } satisfies FormResponseTable);
}
