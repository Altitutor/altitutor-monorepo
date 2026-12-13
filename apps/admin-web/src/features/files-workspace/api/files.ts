import type { Database } from '@altitutor/shared';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { filesWorkspaceKey, isWorkspaceItemKind, type WorkspaceItemKind } from '../constants';
import { readWorkspaceFilters, type WorkspaceFilters, type WorkspaceSort, type WorkspaceTopicLabel } from '../catalog';

export { defaultWorkspaceSort, type WorkspaceSort } from '../catalog';

export type WorkspaceFile = Database['public']['Views']['vadmin_workspace_files']['Row'];
export type WorkspaceItem = Database['public']['Views']['vadmin_workspace_items']['Row'] & {
  id: string;
  name: string;
  kind: WorkspaceItemKind;
  topics: WorkspaceTopicLabel[];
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
  | { type: 'set-publication'; published: boolean; expectedPublished: boolean }
  | { type: 'move'; folderId: string | null; expectedFolderId?: string | null; expectedMoveRevision?: number }
  | { type: 'link-topic'; subjectId: string; topicId: string }
  | { type: 'unlink-topic'; topicId: string }
  | { type: 'trash' | 'restore' | 'complete-upload' };

export const workspacePageSize = 75;
export const workspaceFileKey = (id: string) => [...filesWorkspaceKey, 'file', id] as const;

export async function listWorkspaceItems(
  options: { folderId: string | null; search: string; trash: boolean; sort: WorkspaceSort; filters?: WorkspaceFilters; offset: number; exactFileId?: string },
  signal: AbortSignal,
): Promise<WorkspaceItem[]> {
  const { folderId, search, trash, sort, filters = readWorkspaceFilters({}), offset, exactFileId } = options;
  const kinds = filters.kinds.filter(isWorkspaceItemKind);
  const queryKinds = kinds.includes('database') ? [...new Set([...kinds, 'form'])] : kinds;
  if (filters.kinds.length && !kinds.length) return [];
  let query = getSupabaseClient().from('vadmin_workspace_items').select(
    'id,kind,name,folder_id,created_at,updated_at,deleted_at,mimetype,size_bytes,is_agent_skill,topic_ids,topic_labels,has_stored_asset,can_trash',
  );

  if (trash) query = query.not('deleted_at', 'is', null);
  else query = query.is('deleted_at', null);
  if (exactFileId) query = query.eq('kind', 'file').eq('id', exactFileId);

  if (!trash && (folderId || !search)) {
    query = folderId ? query.eq('folder_id', folderId) : query.is('folder_id', null);
  }
  if (queryKinds.length) query = query.in('kind', queryKinds);
  if (filters.includeLinked && !filters.includeUnlinked) query = query.filter('topic_ids', 'neq', '{}');
  else if (!filters.includeLinked && filters.includeUnlinked) {
    query = filters.topicIds.length
      ? query.or(`topic_ids.eq.{},topic_ids.ov.{${filters.topicIds.join(',')}}`)
      : query.filter('topic_ids', 'eq', '{}');
  } else if (!filters.includeLinked && filters.topicIds.length) {
    query = query.overlaps('topic_ids', filters.topicIds);
  }
  if (search) query = query.textSearch('search_vector', search, { type: 'websearch', config: 'english' });

  const { data, error } = await query
    .order(sort.field, { ascending: sort.direction === 'asc', nullsFirst: false })
    .order('kind').order('id').range(offset, offset + workspacePageSize - 1).abortSignal(signal);
  if (error) throw new Error(error.message);
  return (data ?? []).flatMap((row) =>
    row.id && row.name && isWorkspaceItemKind(row.kind)
      ? [{ ...row, id: row.id, name: row.name, kind: row.kind, search_vector: null,
          topics: Array.isArray(row.topic_labels) ? row.topic_labels.filter(isWorkspaceTopicLabel) : [] }]
      : [],
  );
}

function isWorkspaceTopicLabel(value: unknown): value is WorkspaceTopicLabel {
  return !!value && typeof value === 'object' && 'id' in value && typeof value.id === 'string'
    && 'name' in value && typeof value.name === 'string';
}

export async function listWorkspaceFilterTopics(signal: AbortSignal) {
  const pageSize = 500;
  const topics: { value: string; label: string }[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await getSupabaseClient().from('topics')
      .select('id,name,code,subjects(name)').is('deleted_at', null).order('name').order('id')
      .range(offset, offset + pageSize - 1).abortSignal(signal);
    if (error) throw new Error(error.message);
    for (const topic of data) topics.push({
      value: topic.id,
      label: [topic.name, topic.subjects?.name, topic.code].filter(Boolean).join(' · '),
    });
    if (data.length < pageSize) return topics;
  }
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
