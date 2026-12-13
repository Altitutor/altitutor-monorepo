import type { AdminFormRow, AdminFormVersionRow } from '../types';

export class FormRequestError extends Error {
  constructor(message: string, readonly status: number, readonly currentForm?: AdminFormRow) {
    super(message);
  }
}

export async function formRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new FormRequestError(payload?.error ?? 'Could not complete the form request.', response.status, payload?.form);
  }
  return payload as T;
}

export type WorkspaceFormDetail = { form: AdminFormRow; versions: AdminFormVersionRow[]; staffId: string };

function formEndpoint(id: string) {
  return `/api/forms/${encodeURIComponent(id)}`;
}

export function getWorkspaceForm(id: string, signal?: AbortSignal) {
  return formRequest<WorkspaceFormDetail>(formEndpoint(id), { signal });
}

export function createWorkspaceForm(input: { id: string; name: string; folderId: string | null }) {
  return formRequest('/api/forms', { method: 'POST', body: JSON.stringify(input) });
}

export function archiveWorkspaceForm(id: string) {
  return formRequest(formEndpoint(id), { method: 'DELETE' });
}

export function formDraftPayload(form: AdminFormRow, expectedRevision: string, revision: string) {
  return {
    expectedRevision, revision, expectedPublishedVersionId: form.latest_published_version_id,
    name: form.name,
    purpose: form.purpose,
    workflowKey: form.workflow_key,
    workflowRequestExpiryDays: form.workflow_request_expiry_days,
    accessType: form.access_type,
    submissionLimit: form.submission_limit,
    blocks: form.draft_blocks,
    thankYouMessage: form.draft_thank_you_message,
  };
}

export function saveWorkspaceForm(id: string, draft: ReturnType<typeof formDraftPayload>) {
  return formRequest<{ form: AdminFormRow }>(formEndpoint(id), {
    method: 'PATCH', body: JSON.stringify(draft),
  });
}

export function publishWorkspaceForm(id: string, revision: string, requestId: string) {
  return formRequest<{ version: AdminFormVersionRow; token: string }>(`${formEndpoint(id)}/publish`, {
    method: 'POST', body: JSON.stringify({ revision, requestId }),
  });
}
