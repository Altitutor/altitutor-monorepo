import { createHash, createHmac } from 'node:crypto';
import { z } from 'zod';
import { captureApiError } from '@/lib/sentry/capture-api-error';
import { createId, forkChangedFormQuestions, isQuestionBlock, validateFormDefinition, type FormBlock, type Json } from '@altitutor/shared';
import { openWorkspaceForm, workspaceFormBlocks } from '@/features/forms/server/workspace-form';

const publication = z.object({
  revision: z.uuid(),
  requestId: z.uuid(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await openWorkspaceForm((await params).id);
  if ('response' in access) return access.response;

  const input = publication.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: 'Invalid publish request.' }, { status: 400 });

  const { form } = access;
  let blocks = form.draft_blocks as unknown as FormBlock[];
  if (form.draft_revision === input.data.revision) {
    const definition = workspaceFormBlocks.safeParse(blocks);
    if (!definition.success) {
      return Response.json({ error: 'The draft contains an invalid block. Review the questions and try again.' }, { status: 400 });
    }
    const errors = validateFormDefinition({ blocks: definition.data, thankYouMessage: form.draft_thank_you_message });
    if (errors.length) return Response.json({ error: errors.join(' ') }, { status: 400 });

    if (form.latest_published_version_id) {
      const [previous, history] = await Promise.all([
        access.db.from('form_versions').select('blocks').eq('id', form.latest_published_version_id).single(),
        access.db.rpc('workspace_form_response_columns', { p_form_id: form.id }),
      ]);
      if (previous.error || history.error) {
        return Response.json({ error: 'Could not verify the published version.' }, { status: 503 });
      }
      const published = previous.data.blocks as unknown as FormBlock[];
      const currentIds = new Set(published.map((block) => block.id));
      const retiredIds = new Set(history.data.filter(({ id }) => !currentIds.has(id)).map(({ id }) => id));
      blocks = forkChangedFormQuestions(published, blocks).blocks.map((block) =>
        isQuestionBlock(block) && retiredIds.has(block.id) ? { ...block, id: createId('question') } : block,
      );
    }
  }

  const signingKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!signingKey) return Response.json({ error: 'Could not issue a form link.' }, { status: 503 });
  const token = createHmac('sha256', signingKey)
    .update(`altitutor-form-publication:${form.id}:${input.data.revision}:${input.data.requestId}`)
    .digest('base64url');
  const { data, error } = await access.admin.rpc('publish_workspace_form', {
    p_id: form.id,
    p_revision: input.data.revision,
    p_token_hash: createHash('sha256').update(token).digest('base64url'),
    p_staff_id: access.staffId,
    p_blocks: blocks as unknown as Json,
  });
  if (error) {
    if (error.code === 'PT409') return Response.json({ error: error.message }, { status: 409 });
    if (error.code === '23505') {
      return Response.json({ error: 'That workflow or publication is already in use.' }, { status: 409 });
    }
    if (error.code === 'P0002') return Response.json({ error: 'This form is unavailable.' }, { status: 404 });
    captureApiError(error, '/api/forms/[id]/publish');
    return Response.json({ error: 'Could not publish the form. Try again.' }, { status: 503 });
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return Response.json({ error: 'Could not verify the publication. Try again.' }, { status: 503 });
  }
  return Response.json({ ...data, token });
}
