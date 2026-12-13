import 'server-only';

import { FORM_ACCESS_TYPES, FORM_MODEL_OPTION_SOURCES, FORM_SUBMISSION_LIMITS, FORM_WORKFLOW_KEYS, type FormBlock, type Tables } from '@altitutor/shared';
import { requireFilesWorkspace } from '@/features/files-workspace/server/access';
import { z } from 'zod';

export const formId = z.uuid();

export async function openWorkspaceForm(id: string) {
  if (!formId.safeParse(id).success) {
    return { response: Response.json({ error: 'Form not found.' }, { status: 404 }) } as const;
  }
  const access = await requireFilesWorkspace();
  if ('response' in access) return { response: access.response } as const;
  const result = await access.db.from('forms').select('*').eq('id', id).maybeSingle();
  if (result.error) return { response: Response.json({ error: 'Could not open this form.' }, { status: 503 }) } as const;
  const form = result.data;
  if (form?.folder_id) {
    const folder = await access.db.from('notes_folders').select('id').eq('id', form.folder_id).is('deleted_at', null).maybeSingle();
    if (folder.error) return { response: Response.json({ error: 'Could not open this folder.' }, { status: 503 }) } as const;
    if (!folder.data) return { response: Response.json({ error: 'Form not found.' }, { status: 404 }) } as const;
  }
  if (!form) return { response: Response.json({ error: 'Form not found.' }, { status: 404 }) } as const;
  return { ...access, form };
}

export function draftForm(form: Tables<'forms'>) {
  const hasDraftMetadata = form.draft_name !== null;
  return {
    ...form,
    name: form.draft_name ?? form.name,
    purpose: form.draft_purpose ?? form.purpose,
    access_type: form.draft_access_type ?? form.access_type,
    submission_limit: form.draft_submission_limit ?? form.submission_limit,
    workflow_key: hasDraftMetadata ? form.draft_workflow_key : form.workflow_key,
    workflow_request_expiry_days: hasDraftMetadata ? form.draft_workflow_request_expiry_days : form.workflow_request_expiry_days,
  };
}

const button = z.looseObject({
  id: z.string(), label: z.string(), href: z.string(), style: z.enum(['primary', 'secondary']),
  openInNewTab: z.boolean().optional(),
});
const labelledOption = z.looseObject({
  id: z.string(), label: z.string(), value: z.string(), allowOtherText: z.boolean().optional(),
});
const blockFields = { id: z.string() };
const questionFields = { ...blockFields, title: z.string(), required: z.boolean(), description: z.string().optional() };
const choiceFields = {
  ...questionFields,
  options: z.array(labelledOption),
  optionSource: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('static') }),
    z.object({ kind: z.literal('model'), source: z.enum(FORM_MODEL_OPTION_SOURCES) }),
  ]).optional(),
};
const formBlock = z.discriminatedUnion('type', [
  z.looseObject({
    ...blockFields, type: z.literal('content'), title: z.string().optional(),
    body: z.record(z.string(), z.unknown()), buttons: z.array(button).optional(),
  }),
  z.looseObject({ ...choiceFields, type: z.literal('single_choice') }),
  z.looseObject({ ...choiceFields, type: z.literal('multi_select') }),
  z.looseObject({ ...questionFields, type: z.literal('short_text') }),
  z.looseObject({ ...questionFields, type: z.literal('long_text') }),
  z.looseObject({
    ...questionFields, type: z.literal('number'), display: z.enum(['input', 'slider', 'rating']),
    min: z.number().optional(), max: z.number().optional(), step: z.number().optional(),
  }),
]);
export const workspaceFormBlocks = z.array(formBlock) satisfies z.ZodType<FormBlock[]>;

export const formDraftPayload = z.object({
  expectedRevision: z.uuid(),
  expectedPublishedVersionId: z.uuid().nullable(),
  revision: z.uuid(),
  name: z.string().transform((value) => value.trim() || 'Untitled form'),
  purpose: z.string().regex(/^[a-z0-9_:-]+$/),
  workflowKey: z.enum(FORM_WORKFLOW_KEYS).nullable(),
  workflowRequestExpiryDays: z.int().positive().nullable(),
  accessType: z.enum(FORM_ACCESS_TYPES),
  submissionLimit: z.enum(FORM_SUBMISSION_LIMITS),
  blocks: workspaceFormBlocks,
  thankYouMessage: z.string(),
});
