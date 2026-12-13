import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '../supabase/generated';

export type PublishedWorkspaceFile = { id: string; filename: string };

export async function listPublishedWorkspaceFiles(client: SupabaseClient<Database>, signal: AbortSignal) {
  const files: PublishedWorkspaceFile[] = [];
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client.from('vstudent_published_workspace_files')
      .select('id,filename').order('filename').order('id').range(offset, offset + pageSize - 1).abortSignal(signal);
    if (error) throw new Error('Could not load published files.');
    for (const row of data) {
      if (row.id) files.push({ id: row.id, filename: row.filename || 'File' });
    }
    if (data.length < pageSize) return files;
  }
}

export function publishedWorkspaceFilePath(id: string, download = false) {
  const path = `/api/resources/published-files/${encodeURIComponent(id)}`;
  return download ? `${path}?download` : path;
}

export async function getPublishedWorkspaceFileUrl(endpoint: string, token?: string) {
  const response = await fetch(endpoint, { headers: token ? { Authorization: `Bearer ${token}` } : undefined, cache: 'no-store' });
  const payload: unknown = await response.json().catch(() => null);
  if (response.ok && payload && typeof payload === 'object' && 'url' in payload && typeof payload.url === 'string') return payload.url;
  if (payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string') throw new Error(payload.error);
  throw new Error('Could not open this file.');
}
