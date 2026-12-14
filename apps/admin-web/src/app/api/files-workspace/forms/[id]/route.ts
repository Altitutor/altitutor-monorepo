import { z } from 'zod';
import { filesError } from '@/features/files-workspace/server/access';
import { openWorkspaceForm } from '@/features/forms/server/workspace-form';

const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('restore') }),
  z.object({
    type: z.literal('move'),
    folderId: z.uuid().nullable(),
    expectedFolderId: z.uuid().nullable(),
    expectedMoveRevision: z.int().nonnegative().optional(),
  }),
]);

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const input = action.safeParse(await request.json().catch(() => null));
  if (!input.success) return filesError('Invalid form change.');

  const access = await openWorkspaceForm((await params).id);
  if ('response' in access) return access.response;
  const { form, db, admin, staffId } = access;

  if (input.data.type === 'restore') {
    const { error } = await admin.rpc('restore_workspace_form', { p_id: form.id, p_staff_id: staffId });
    return error ? filesError('Could not restore the form.', 503) : Response.json({ id: form.id });
  }

  const { folderId, expectedFolderId, expectedMoveRevision } = input.data;
  if (form.archived_at || form.folder_id !== expectedFolderId
    || (expectedMoveRevision !== undefined && form.move_revision !== expectedMoveRevision)) {
    return filesError('This form has already moved or was archived.', 409);
  }
  if (folderId) {
    const destination = await db.from('notes_folders').select('id').eq('id', folderId).is('deleted_at', null).maybeSingle();
    if (destination.error) return filesError('Could not verify the destination folder.', 503);
    if (!destination.data) return filesError('This folder is unavailable.', 404);
  }
  const { data, error } = await admin.from('forms').update({
    folder_id: folderId, updated_at: new Date().toISOString(), updated_by: staffId,
  }).eq('id', form.id).eq('move_revision', form.move_revision).is('archived_at', null)
    .select('move_revision').maybeSingle();
  if (error?.code === '23514') return filesError('This folder is unavailable.', 409);
  if (error) return filesError('Could not move the form.', 503);
  return data ? Response.json({ moveRevision: data.move_revision }) : filesError('This form has already moved or was archived.', 409);
}
