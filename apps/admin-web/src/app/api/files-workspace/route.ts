import { z } from 'zod';
import { workspaceBucket, workspaceUploadLimit } from '@/features/files-workspace/constants';
import { filesError, requireFilesWorkspace } from '@/features/files-workspace/server/access';

const upload = z.object({
  id: z.guid(),
  folderId: z.guid().nullable(),
  name: z.string().trim().min(1).max(255).regex(/^[^\p{Cc}/\\]+$/u),
  mime: z.string().max(255).regex(/^[a-z0-9.+_-]+\/[a-z0-9.+_-]+$/i),
  size: z.number().int().min(1).max(workspaceUploadLimit),
});

export async function POST(request: Request) {
  const access = await requireFilesWorkspace();
  if ('response' in access) return access.response;
  const parsed = upload.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) return filesError('Choose a valid file up to 50 MB.');

  const item = parsed.data;
  const { error } = await access.admin.rpc('reserve_workspace_file', {
    p_id: item.id,
    p_staff_id: access.staffId,
    p_folder_id: item.folderId ?? undefined,
    p_name: item.name,
    p_mime: item.mime,
    p_size: item.size,
  });
  if (error) return filesError('The upload could not be prepared. Check the folder and try again.', 409);

  // Recover uploads that reached Storage before a browser or network interruption.
  const { error: incomplete } = await access.admin.rpc('finish_workspace_file', {
    p_id: item.id,
    p_staff_id: access.staffId,
  });
  if (!incomplete) return Response.json({ ready: true });
  if (incomplete.code !== '23514') return filesError('Could not check the upload. Try again.', 503);

  const { data, error: signingError } = await access.admin.storage.from(workspaceBucket)
    .createSignedUploadUrl(`${item.id}/original`, { upsert: false });
  if (signingError) return filesError('Could not start the upload. Try again.', 503);
  return Response.json({ ready: false, signedUrl: data.signedUrl });
}
