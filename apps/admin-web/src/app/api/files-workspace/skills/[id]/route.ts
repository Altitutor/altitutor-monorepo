import { z } from 'zod';
import { filesError, requireFilesWorkspace } from '@/features/files-workspace/server/access';
import { extractTextFromNoteContent } from '@/shared/utils/noteContentUtils';

const documentId = z.guid();
const skillChange = z.discriminatedUnion('type', [
  z.object({ type: z.literal('publish'), id: z.guid(), revision: z.number().int().nonnegative(), expectedSkillId: z.guid().nullable(), description: z.string().trim().min(1).max(300) }),
  z.object({ type: z.literal('revoke'), id: z.guid() }),
]);
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  const access = await requireFilesWorkspace();
  if ('response' in access) return access.response;
  const { id } = await params;
  if (!documentId.safeParse(id).success) return filesError('Document not found.', 404);

  const { data, error } = await access.db.from('workspace_skill_revisions')
    .select('id,document_revision,description,approved_at')
    .eq('document_id', id).is('revoked_at', null).maybeSingle();
  if (error) return filesError('Could not load skill publication.', 503);
  return Response.json({ published: data });
}

export async function PATCH(request: Request, { params }: Context) {
  const access = await requireFilesWorkspace();
  if ('response' in access) return access.response;
  const { id } = await params;
  if (!documentId.safeParse(id).success) return filesError('Document not found.', 404);
  const parsed = skillChange.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) return filesError('Enter when agents should use this skill.');
  const change = parsed.data;

  if (change.type === 'revoke') {
    const { error } = await access.admin.rpc('revoke_workspace_skill', { p_document_id: id, p_id: change.id });
    if (error) return filesError('Could not revoke the skill. Try again.', 409);
    return Response.json({ id });
  }

  const { data: receipt, error: receiptError } = await access.admin.from('workspace_skill_revisions').select('id')
    .eq('id', change.id).eq('document_id', id).eq('approved_by', access.staffId).maybeSingle();
  if (receiptError) return filesError('Could not check the publication request.', 503);
  if (receipt) return Response.json({ id });

  const { data: document, error: readError } = await access.db.from('notes_documents').select('content,admin_revision')
    .eq('id', id).is('deleted_at', null).maybeSingle();
  if (readError) return filesError('Could not check the document.', 503);
  if (!document) return filesError('Document not found.', 404);
  if (document.admin_revision !== change.revision) return filesError('The document changed. Review the latest version before publishing.', 409);
  if (!extractTextFromNoteContent(document.content)) return filesError('Add instructions before publishing the skill.');
  if (JSON.stringify(document.content).length > 20_000) return filesError('Keep agent instructions under 20,000 characters including formatting.');

  const { error } = await access.admin.rpc('publish_workspace_skill', {
    p_id: change.id,
    p_document_id: id,
    p_expected_revision: change.revision,
    p_description: change.description,
    p_expected_skill_id: change.expectedSkillId ?? undefined,
    p_staff_id: access.staffId,
  });
  if (error?.code === '40001' || error?.code === '23514') {
    return filesError('The publication changed. Review the latest version before publishing.', 409);
  }
  if (error) return filesError('Could not confirm publication. Retry the same request.', 503);
  return Response.json({ id });
}
