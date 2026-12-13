import { z } from 'zod';
import { authenticateStudentRequest } from '@/shared/lib/supabase/request-client';
import { getServerSupabaseAdmin } from '@/shared/lib/supabase/server';

const noCache = { 'Cache-Control': 'private, no-store' };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.guid().safeParse(id).success) return Response.json({ error: 'File is unavailable.' }, { status: 404, headers: noCache });
  const client = await authenticateStudentRequest(request);
  if (!client) return Response.json({ error: 'Sign in to open this file.' }, { status: 401, headers: noCache });
  // Ownership, active student status, upload completeness, and current publication are enforced by this facade.
  const { data: file, error } = await client.from('vstudent_published_workspace_files')
    .select('storage_path,filename').eq('id', id).maybeSingle();
  if (error) return Response.json({ error: 'Could not load the file.' }, { status: 503, headers: noCache });
  if (!file?.storage_path) return Response.json({ error: 'This file is unavailable. Refresh Resources and try again.' }, { status: 404, headers: noCache });
  const download = new URL(request.url).searchParams.has('download');
  const { data, error: signingError } = await getServerSupabaseAdmin().storage.from('admin-workspace-files')
    .createSignedUrl(file.storage_path, 60, download ? { download: file.filename || true } : undefined);
  if (signingError || !data) return Response.json({ error: 'Could not open this file.' }, { status: 503, headers: noCache });
  return Response.json({ url: data.signedUrl }, { headers: noCache });
}
