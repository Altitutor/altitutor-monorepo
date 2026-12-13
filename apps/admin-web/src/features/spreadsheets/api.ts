import type { WorkbookChange, WorkbookChangeResult, WorkbookSnapshot } from './types';

const workbookApiPath = '/api/workbooks';

async function workbookRequest<Result>(url: string, options: RequestInit, allowConflict = false): Promise<Result> {
  const response = await fetch(url, options);
  const data: unknown = await response.json().catch(() => null);
  const fields = data && typeof data === 'object' ? data : null;
  if (response.ok || (allowConflict && response.status === 409 && fields && 'status' in fields && fields.status === 'conflict')) {
    return data as Result;
  }
  throw new Error(fields && 'error' in fields && typeof fields.error === 'string'
    ? fields.error
    : 'Could not open or save the spreadsheet. Try again.');
}

export function createWorkbook(input: { id: string; title: string; folderId: string | null }) {
  return workbookRequest<{ id: string }>(workbookApiPath, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
}

function workbookUrl(id: string) {
  return `${workbookApiPath}/${encodeURIComponent(id)}`;
}

export function getWorkbook(id: string, signal?: AbortSignal) {
  return workbookRequest<WorkbookSnapshot>(workbookUrl(id), { signal });
}

export function changeWorkbook(id: string, change: WorkbookChange) {
  return workbookRequest<WorkbookChangeResult>(workbookUrl(id), {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change),
  }, true);
}
