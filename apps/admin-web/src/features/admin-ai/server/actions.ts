'use server';

import { requestSessionBillingAdjustments } from '@/features/billing/api/session-adjustments';
import { getConnectedCodexProviders } from './codex-model';
import { after } from 'next/server';
import { syncStudentToStripeCustomer } from '@/shared/lib/stripe/sync-customer';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { agentReasoningOptions } from '../reasoning';
import { agentWriteName } from '../write-tools';

import { chatSettingsSchema, getAdminAiClient, getChatApiKey, getChatProfiles, getChatProviderKind, getChatSettings } from './settings';

const uuid = z.uuid();

export async function saveAdminAiSettings(_previous: string, form: FormData) {
  const client = await getAdminAiClient();
  if (!client) return 'Administrator access required.';

  const parsed = chatSettingsSchema.safeParse({
    model_profile_id: form.get('model_profile_id') || null,
    reasoning_effort: form.get('reasoning_effort') || null,
    system_prompt: form.get('system_prompt'),
  });
  if (!parsed.success) return 'Enter a valid model and a system prompt of 1–8,000 characters.';

  try {
    const profileId = parsed.data.model_profile_id;
    if (profileId) {
      const profiles = await getChatProfiles(client);
      const profile = profiles.find(({ id }) => id === profileId);
      const kind = profile && getChatProviderKind(profile.provider);
      if (!profile || !kind) return 'Select a supported chat model.';
      if (parsed.data.reasoning_effort && !agentReasoningOptions(kind, profile.model).includes(parsed.data.reasoning_effort)) {
        return 'Choose a reasoning effort supported by this model.';
      }
      if (profile.id !== (await getChatSettings(client)).model_profile_id) {
        if (kind === 'codex' && !(await getConnectedCodexProviders()).has(profile.provider.id)) {
          return 'Connect ChatGPT in Model providers first.';
        }
        if (kind !== 'codex' && !getChatApiKey(kind)) return 'Add a server API key for this provider first.';
      }
    } else if (parsed.data.reasoning_effort) {
      return 'Select a chat model first.';
    }
    const { error } = await client.from('admin_ai_chat_settings').update(parsed.data).eq('id', true).select('id').single();
    if (error) return 'AI settings could not be saved.';
    revalidatePath('/settings/agent');
    revalidatePath('/agent');
    return 'AI settings saved.';
  } catch {
    return 'AI settings could not be saved.';
  }
}

export async function changeAgentChat(id: string, action: 'archive' | 'restore' | 'delete') {
  const client = await getAdminAiClient();
  if (!client || !uuid.safeParse(id).success) return 'Chat is unavailable.';
  if (action !== 'archive' && action !== 'restore' && action !== 'delete') return 'Invalid chat action.';

  const table = client.from('admin_ai_chat_threads');
  const now = new Date().toISOString();
  const query = action === 'delete'
    ? table.delete().not('archived_at', 'is', null)
    : action === 'archive'
      ? table.update({ archived_at: now, updated_at: now }).is('archived_at', null)
      : table.update({ archived_at: null, updated_at: now }).not('archived_at', 'is', null);
  const { data, error } = await query.eq('id', id).select('id').maybeSingle();
  if (error || !data) return 'The chat changed or is unavailable. Refresh and try again.';
  revalidatePath('/agent');
  revalidatePath('/settings/agent/archive');
  return '';
}


export async function toggleAgentWrite(form: FormData) {
  const client = await getAdminAiClient();
  const tool = agentWriteName.safeParse(form.get('tool'));
  const enabled = z.enum(['true', 'false']).safeParse(form.get('enabled'));
  if (!client || !tool.success || !enabled.success) throw new Error('Invalid write tool setting.');
  const { data } = await client.auth.getClaims();
  if (!data?.claims.sub) throw new Error('Administrator access required.');
  const { error } = await client.from('admin_agent_write_tools').upsert({
    tool_name: tool.data,
    enabled: enabled.data === 'true',
    updated_by: data.claims.sub,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error('Could not save the write tool setting.');
  revalidatePath('/settings/agent/tools');
}

export async function decideAgentWrite(threadId: string, proposalId: string, approve: boolean) {
  const client = await getAdminAiClient();
  if (!client || !uuid.safeParse(threadId).success || !uuid.safeParse(proposalId).success || typeof approve !== 'boolean') {
    return 'This proposal is unavailable.';
  }
  const { data, error } = await client.rpc('decide_admin_agent_write', {
    p_id: proposalId, p_thread: threadId, p_approve: approve,
  });
  if (error) return 'This action could not be completed. Refresh and check its status before trying again.';
  if (approve && data === 'applied') {
    const { data: receipt } = await client.from('admin_agent_write_proposals')
      .select('result_id,domain_result').eq('thread_id', threadId).eq('id', proposalId).maybeSingle();
    const operations = z.object({
      syncStudentCustomer: z.boolean().optional(),
      billingAdjustmentIds: z.array(z.guid()).optional(),
    }).safeParse(receipt?.domain_result).data;
    const studentId = operations?.syncStudentCustomer ? receipt?.result_id : null;
    const adjustmentIds = operations?.billingAdjustmentIds ?? [];
    if (studentId) after(() => syncStudentToStripeCustomer(studentId, `agent-profile:${proposalId}`));
    if (adjustmentIds.length) after(() => requestSessionBillingAdjustments(client, adjustmentIds));
  }
  revalidatePath('/agent');
  return '';
}

export async function setAgentChatPinned(id: string, pinned: boolean) {
  const client = await getAdminAiClient();
  if (!client || !uuid.safeParse(id).success || typeof pinned !== 'boolean') return 'Chat is unavailable.';
  const { data, error } = await client.from('admin_ai_chat_threads')
    .update({ pinned_at: pinned ? new Date().toISOString() : null })
    .eq('id', id).is('archived_at', null).select('id').maybeSingle();
  if (error || !data) return 'The chat changed or is unavailable. Refresh and try again.';
  revalidatePath('/agent');
  return '';
}
