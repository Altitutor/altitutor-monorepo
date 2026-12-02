import type { Database } from '@altitutor/shared';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { filesWorkspaceKey, isWorkspaceItemKind, trashWorkspaceItemKinds, type WorkspaceItemKind } from '../constants';

export type WorkspaceFile = Database['public']['Views']['vadmin_workspace_files']['Row'];
export type WorkspaceItem = Database['public']['Views']['vadmin_workspace_items']['Row'] & {
  id: string;
  name: string;
  kind: WorkspaceItemKind;
};
export type WorkspaceTopicLink = {
  topic_id: string;
  teaching: boolean;
  internal: boolean;
  topics: {
    id: string;
    name: string;
    code: string | null;
    subject_id: string;
    subjects: { id: string; name: string; long_name: string | null; short_name: string | null } | null;
  };
};
export type WorkspaceFileDetail = {
  file: WorkspaceFile;
  links: WorkspaceTopicLink[];
  ownerName: string | null;
  hasTeachingLinks: boolean;
  previewUrl: string | null;
  downloadUrl: string | null;
  externalUrl: string | null;
};
export type WorkspaceFileChange =
  | { type: 'rename'; name: string }
  | { type: 'move'; folderId: string | null; expectedFolderId?: string | null; expectedMoveRevision?: number }
  | { type: 'link-topic'; subjectId: string; topicId: string }
  | { type: 'unlink-topic'; topicId: string }
  | { type: 'trash' | 'restore' | 'complete-upload' };

export type WorkspaceSort = { field: 'name' | 'updated_at'; direction: 'asc' | 'desc' };
export const defaultWorkspaceSort: WorkspaceSort = { field: 'name', direction: 'asc' };
export const workspacePageSize = 75;
export const workspaceFileKey = (id: string) => [...filesWorkspaceKey, 'file', id] as const;

export async function listWorkspaceItems(
  options: { folderId: string | null; search: string; trash: boolean; sort: WorkspaceSort; offset: number },
  signal: AbortSignal,
): Promise<WorkspaceItem[]> {
  const { folderId, search, trash, sort, offset } = options;
  let query = getSupabaseClient().from('vadmin_workspace_items')
    .select('id,kind,name,folder_id,created_at,updated_at,deleted_at,mimetype,size_bytes,is_agent_skill');

  if (trash) query = query.in('kind', trashWorkspaceItemKinds).not('deleted_at', 'is', null);
  else query = query.is('deleted_at', null);

  if (!trash && (folderId || !search)) {
    query = folderId ? query.eq('folder_id', folderId) : query.is('folder_id', null);
  }
  if (search) query = query.textSearch('search_vector', search, { type: 'websearch', config: 'english' });

  const { data, error } = await query
    .order(sort.field, { ascending: sort.direction === 'asc', nullsFirst: false })
    .order('kind').order('id').range(offset, offset + workspacePageSize - 1).abortSignal(signal);
  if (error) throw new Error(error.message);
  return (data ?? []).flatMap((row) =>
    row.id && row.name && isWorkspaceItemKind(row.kind)
      ? [{ ...row, id: row.id, name: row.name, kind: row.kind, search_vector: null }]
      : [],
  );
}

export class WorkspaceRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function workspaceRequest<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/files-workspace${path}`, {
    method,
    signal,
    ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
  });
  if (!response.ok) {
    const data: unknown = await response.json().catch(() => null);
    const message = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
      ? data.error : 'Could not complete this file request.';
    throw new WorkspaceRequestError(message, response.status);
  }
  return response.json() as Promise<T>;
}

export function fetchWorkspaceFile(id: string, signal?: AbortSignal) {
  return workspaceRequest<WorkspaceFileDetail>(`/${encodeURIComponent(id)}`, 'GET', undefined, signal);
}

export function changeWorkspaceFile(id: string, change: WorkspaceFileChange) {
  return workspaceRequest<{ id: string; moveRevision?: number }>(`/${encodeURIComponent(id)}`, 'PATCH', change);
}

export async function downloadWorkspaceFile(id: string) {
  const { downloadUrl } = await workspaceRequest<{ downloadUrl: string }>(`/${encodeURIComponent(id)}?download`);
  window.location.assign(downloadUrl);
}

function sendUpload(signedUrl: string, file: File, onProgress: (progress: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', signedUrl);
    request.timeout = 300_000;
    request.setRequestHeader('x-upsert', 'false');
    const apiKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (apiKey) request.setRequestHeader('apikey', apiKey);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.min(99, Math.round(100 * event.loaded / event.total)));
    };
    const failed = () => reject(new Error('Could not upload the file. You can retry.'));
    request.onerror = failed;
    request.ontimeout = failed;
    request.onabort = failed;
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else failed();
    };
    const payload = new FormData();
    payload.append('cacheControl', '3600');
    payload.append('', file);
    request.send(payload);
  });
}

export async function uploadWorkspaceFile(
  id: string,
  file: File,
  folderId: string | null,
  onProgress: (progress: number) => void,
) {
  const prepared = await workspaceRequest<{ ready: true } | { ready: false; signedUrl: string }>(
    '', 'POST', { id, folderId, name: file.name, mime: file.type || 'application/octet-stream', size: file.size },
  );
  if (!prepared.ready) {
    await sendUpload(prepared.signedUrl, file, onProgress);
    await changeWorkspaceFile(id, { type: 'complete-upload' });
  }
  onProgress(100);
}
