'use server';

import { getConnectedCodexProviders } from './codex-model';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { chatSettingsSchema, getAdminAiClient, getChatApiKey, getChatProfiles, getChatProviderKind, getChatSettings } from './settings';

const uuid = z.uuid();

export async function saveAdminAiSettings(_previous: string, form: FormData) {
  const client = await getAdminAiClient();
  if (!client) return 'Administrator access required.';

  const parsed = chatSettingsSchema.safeParse({
    model_profile_id: form.get('model_profile_id') || null,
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
      if (profile.id !== (await getChatSettings(client)).model_profile_id) {
        if (kind === 'codex' && !(await getConnectedCodexProviders()).has(profile.provider.id)) {
          return 'Connect ChatGPT in Model providers first.';
        }
        if (kind !== 'codex' && !getChatApiKey(kind)) return 'Add a server API key for this provider first.';
      }
    }
    const { error } = await client.from('admin_ai_chat_settings').update(parsed.data).eq('id', true).select('id').single();
    if (error) return 'AI settings could not be saved.';
    revalidatePath('/settings/agent');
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
