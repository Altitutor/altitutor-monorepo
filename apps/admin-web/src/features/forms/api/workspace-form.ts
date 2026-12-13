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
  if (!response.ok) {
    const payload: { error?: string; form?: AdminFormRow } | null = await response.json().catch(() => null);
    throw new FormRequestError(payload?.error ?? 'Could not complete the form request.', response.status, payload?.form);
  }
  return response.json() as Promise<T>;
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

export function editableFormDraft(form: AdminFormRow) {
  const { name, purpose, workflow_key, workflow_request_expiry_days,
    access_type, submission_limit, draft_blocks, draft_thank_you_message } = form;
  return { name, purpose, workflow_key, workflow_request_expiry_days,
    access_type, submission_limit, draft_blocks, draft_thank_you_message };
}

export function formDraftPayload(form: AdminFormRow, revision: string) {
  const { name, purpose, workflow_key, workflow_request_expiry_days,
    access_type, submission_limit, draft_blocks, draft_thank_you_message } = editableFormDraft(form);
  return {
    expectedRevision: form.draft_revision,
    expectedPublishedVersionId: form.latest_published_version_id,
    revision, name, purpose,
    workflowKey: workflow_key,
    workflowRequestExpiryDays: workflow_request_expiry_days,
    accessType: access_type,
    submissionLimit: submission_limit,
    blocks: draft_blocks,
    thankYouMessage: draft_thank_you_message,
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
