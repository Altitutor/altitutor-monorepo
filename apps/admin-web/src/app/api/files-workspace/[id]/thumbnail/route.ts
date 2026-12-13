import { z } from 'zod';
import { filesError, requireFilesWorkspace } from '@/features/files-workspace/server/access';
import { canPreviewWorkspaceImage } from '@/features/files-workspace/catalog';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return filesError('File preview unavailable.', 404);
  const access = await requireFilesWorkspace();
  if ('response' in access) return access.response;
  const { data: file, error } = await access.db.from('vadmin_workspace_files')
    .select('mimetype,size_bytes,bucket,storage_path,storage_provider')
    .eq('id', id).is('deleted_at', null).maybeSingle();
  if (error) return filesError('Could not load the file preview.', 503);
  if (!file?.bucket || !file.storage_path || file.storage_provider !== 'supabase'
    || !canPreviewWorkspaceImage(file.mimetype, file.size_bytes)) {
    return filesError('File preview unavailable.', 404);
  }
  const signed = await access.admin.storage.from(file.bucket).createSignedUrl(file.storage_path, 60);
  if (signed.error) return filesError('Could not load the file preview.', 503);
  return new Response(null, { status: 307, headers: { Location: signed.data.signedUrl, 'Cache-Control': 'private, no-store' } });
}
