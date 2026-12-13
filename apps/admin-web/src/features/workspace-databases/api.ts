import type { z } from 'zod';
import type {
  createWorkspaceDatabase,
  DatabaseOperation,
  DatabaseViewConfig,
  WorkspaceDatabaseChange,
  WorkspaceDatabaseSnapshot,
} from './contract';

const path = '/api/workspace-databases';

async function request<T>(url: string, options: RequestInit, allowConflict = false): Promise<T> {
  const response = await fetch(url, options);
  const data: unknown = await response.json().catch(() => null);
  if (response.ok || (response.status === 409 && allowConflict && data && typeof data === 'object'
    && 'status' in data && data.status === 'conflict')) {
    return data as T;
  }
  const message = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
    ? data.error
    : 'Could not open or save the database. Try again.';
  throw new Error(message);
}

export function createDatabase(input: z.infer<typeof createWorkspaceDatabase>) {
  return request<WorkspaceDatabaseChange>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function getDatabase(
  id: string,
  { offset = 0, viewId, trash = false, search, config, month, browse = false, recordId, signal }: {
    offset?: number;
    viewId?: string | null;
    trash?: boolean;
    search?: string;
    config?: DatabaseViewConfig;
    month?: string;
    browse?: boolean;
    recordId?: string;
    signal?: AbortSignal;
  } = {},
) {
  const query = new URLSearchParams({ offset: String(offset) });
  if (viewId) query.set('view', viewId);
  if (trash) query.set('trash', 'true');
  if (search) query.set('search', search);
  if (config) query.set('config', JSON.stringify(config));
  if (month) query.set('month', month);
  if (browse) query.set('browse', 'true');
  if (recordId) query.set('record', recordId);
  return request<WorkspaceDatabaseSnapshot>(`${path}/${encodeURIComponent(id)}?${query}`, { signal });
}

export function changeDatabase(id: string, operation: DatabaseOperation, requestId: string) {
  return request<WorkspaceDatabaseChange>(`${path}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId, operation }),
  }, true);
}
