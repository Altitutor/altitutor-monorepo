import { z } from 'zod';
import { filesError, requireFilesWorkspace } from '@/features/files-workspace/server/access';

const action = z.strictObject({ type: z.enum(['trash', 'restore']) });

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const change = action.safeParse(await request.json().catch(() => undefined));
  if (!z.uuid().safeParse(id).success || !change.success) return filesError('Invalid response table change.');

  const access = await requireFilesWorkspace();
  if ('response' in access) return access.response;
  const form = await access.db.from('forms').select('id').eq('id', id)
    .not('latest_published_version_id', 'is', null).maybeSingle();
  if (form.error) return filesError('Could not open the response table.', 503);
  if (!form.data) return filesError('This published form is unavailable.', 404);

  const trash = access.admin.from('workspace_form_response_trash');
  const result = change.data.type === 'trash'
    ? await trash.upsert({ form_id: id, deleted_by: access.staffId }, { onConflict: 'form_id', ignoreDuplicates: true })
    : await trash.delete().eq('form_id', id);
  if (result.error) return filesError('Could not update the response table.', 503);
  return Response.json({ id });
}
