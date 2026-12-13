import type { FormAccessType, FormBlock, FormSubmissionLimit, FormWorkflowKey } from '@altitutor/shared';

export interface AdminFormRow {
  id: string;
  folder_id: string | null;
  archived_at: string | null;
  draft_revision: string;
  name: string;
  purpose: string;
  workflow_key: FormWorkflowKey | null;
  workflow_request_expiry_days: number | null;
  status: string;
  access_type: FormAccessType;
  submission_limit: FormSubmissionLimit;
  draft_blocks: FormBlock[];
  draft_thank_you_message: string;
  latest_published_version_id: string | null;
  created_at: string;
  updated_at: string;
  response_count?: number;
}

export interface AdminFormVersionRow {
  id: string;
  form_id: string;
  version_number: number;
  name: string | null;
  purpose: string | null;
  draft_revision: string | null;
  blocks: FormBlock[];
  thank_you_message: string;
  published_at: string;
}
