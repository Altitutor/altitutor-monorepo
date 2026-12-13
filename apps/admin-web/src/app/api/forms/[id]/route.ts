import { captureApiError } from '@/lib/sentry/capture-api-error';
import { isAllowedFormButtonHref, type Json } from '@altitutor/shared';
import { draftForm, formDraftPayload, openWorkspaceForm } from '@/features/forms/server/workspace-form';

type Params = { params: Promise<{ id: string }> };

function acknowledgeDraft(form: Parameters<typeof draftForm>[0], expectedPublishedVersionId: string | null) {
  if (form.latest_published_version_id !== expectedPublishedVersionId) {
    return Response.json({ error: 'Another staff member published this form.', form: draftForm(form) }, { status: 409 });
  }
  return Response.json({ form: draftForm(form) });
}

export async function GET(_request: Request, { params }: Params) {
  const access = await openWorkspaceForm((await params).id);
  if ('response' in access) return access.response;

  const { data: versions, error } = await access.db.from('form_versions').select('*')
    .eq('form_id', access.form.id).order('version_number', { ascending: false });
  if (error) return Response.json({ error: 'Could not load published versions.' }, { status: 503 });

  return Response.json({ form: draftForm(access.form), versions, staffId: access.staffId });
}

export async function PATCH(request: Request, { params }: Params) {
  const access = await openWorkspaceForm((await params).id);
  if ('response' in access) return access.response;

  const input = formDraftPayload.safeParse(await request.json().catch(() => null));
  if (!input.success || input.data.revision === input.data.expectedRevision) {
    return Response.json({ error: 'Invalid draft edit.' }, { status: 400 });
  }

  const body = input.data;
  if (access.form.archived_at) return Response.json({ error: 'This form is archived.' }, { status: 409 });
  if (access.form.draft_revision === body.revision) return acknowledgeDraft(access.form, body.expectedPublishedVersionId);
  if (body.blocks.some((block) => block.type === 'content'
    && block.buttons?.some((button) => !isAllowedFormButtonHref(button.href)))) {
    return Response.json({ error: 'Use a valid link in each content button.' }, { status: 400 });
  }

  const save = access.admin.from('forms').update({
    draft_name: body.name,
    draft_purpose: body.purpose,
    draft_workflow_key: body.workflowKey,
    draft_workflow_request_expiry_days: body.workflowKey ? body.workflowRequestExpiryDays : null,
    draft_access_type: body.accessType,
    draft_submission_limit: body.submissionLimit,
    draft_blocks: body.blocks as unknown as Json,
    draft_thank_you_message: body.thankYouMessage,
    draft_revision: body.revision,
    updated_by: access.staffId,
    updated_at: new Date().toISOString(),
  }).eq('id', access.form.id).eq('draft_revision', body.expectedRevision).is('archived_at', null);
  const { data, error } = await (body.expectedPublishedVersionId
    ? save.eq('latest_published_version_id', body.expectedPublishedVersionId)
    : save.is('latest_published_version_id', null)).select('*').maybeSingle();

  if (error) {
    captureApiError(error, '/api/forms/[id]');
    return Response.json({ error: 'Could not save the draft.' }, { status: 503 });
  }
  if (data) return Response.json({ form: draftForm(data) });

  const latest = await openWorkspaceForm(access.form.id);
  if ('response' in latest) return latest.response;
  if (!latest.form.archived_at && latest.form.draft_revision === body.revision) {
    return acknowledgeDraft(latest.form, body.expectedPublishedVersionId);
  }
  return Response.json({ error: 'Another staff member saved this form.', form: draftForm(latest.form) }, { status: 409 });
}

export async function DELETE(_request: Request, { params }: Params) {
  const access = await openWorkspaceForm((await params).id);
  if ('response' in access) return access.response;
  const now = new Date().toISOString();
  const { error } = await access.admin.from('forms').update({
    status: 'archived',
    archived_at: now,
    updated_by: access.staffId,
    updated_at: now,
  }).eq('id', access.form.id).is('archived_at', null);
  if (error) {
    captureApiError(error, '/api/forms/[id]');
    return Response.json({ error: 'Could not archive the form.' }, { status: 503 });
  }
  return Response.json({ id: access.form.id });
}
