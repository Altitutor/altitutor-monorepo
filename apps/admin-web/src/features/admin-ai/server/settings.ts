import 'server-only';
import { CODEX_BASE_URL } from '@altitutor/shared/ucat/codex-oauth/server';
import { z } from 'zod';
import { canUseDefaultAgentPrompt, defaultAgentSystemPrompt } from '../system-prompt';
import { reasoningEffortSchema } from '../reasoning';
import { createClient } from '@/shared/lib/supabase/server-ssr';

type AdminClient = Awaited<ReturnType<typeof createClient>>;

export async function getAdminAiClient() {
  const client = await createClient();
  const [claims, active] = await Promise.all([
    client.auth.getClaims(),
    client.rpc('is_adminstaff_active'),
  ]);
  return claims.data?.claims.sub && !claims.data.claims.client_id &&
    !active.error && active.data === true ? client : null;
}

export const chatSettingsSchema = z.object({
  model_profile_id: z.uuid().nullable(),
  reasoning_effort: reasoningEffortSchema.nullable(),
  system_prompt: z.string().trim().min(1).max(8000),
});

export async function getChatSettings(client: AdminClient) {
  const { data, error } = await client
    .from('admin_ai_chat_settings')
    .select('model_profile_id, system_prompt, reasoning_effort')
    .eq('id', true)
    .single();
  if (error) throw error;
  return { ...data, system_prompt: canUseDefaultAgentPrompt(data.system_prompt) ? defaultAgentSystemPrompt : data.system_prompt };
}

export async function getChatProfiles(client: AdminClient) {
  const { data, error } = await client
    .from('ucat_ai_generation_model_profiles')
    .select('id, name, model, temperature, max_completion_tokens, provider:ucat_ai_generation_providers!inner(id, name, base_url, provider_kind, is_enabled, secret_env_var_name)')
    .eq('is_enabled', true)
    .eq('provider.is_enabled', true)
    .order('name');
  if (error) throw error;
  return data;
}

type ChatProvider = Awaited<ReturnType<typeof getChatProfiles>>[number]['provider'];

export function isCodexChatEnabled() {
  // Device OAuth uses the private Codex transport, scoped to the owned local preview.
  return process.env.NODE_ENV === 'development' &&
    Boolean(process.env.ALTITUTOR_WORKTREE_DEV_MANIFEST && process.env.UCAT_CODEX_OAUTH_ENCRYPTION_KEY);
}

export function getChatProviderKind(provider: ChatProvider) {
  const baseUrl = provider.base_url.replace(/\/+$/, '');
  if (isCodexChatEnabled() && provider.provider_kind === 'codex_oauth' && baseUrl === CODEX_BASE_URL) {
    return 'codex';
  }
  if (provider.provider_kind !== 'chat_completions') return null;
  if (baseUrl === 'https://api.openai.com/v1' && provider.secret_env_var_name === 'OPENAI_API_KEY') {
    return 'openai';
  }
  if (baseUrl === 'https://openrouter.ai/api/v1' && provider.secret_env_var_name === 'OPENROUTER_API_KEY') {
    return 'openrouter';
  }
  return null;
}

export function getChatApiKey(kind: ReturnType<typeof getChatProviderKind>) {
  if (kind === 'openai') return process.env.ADMIN_AI_OPENAI_API_KEY;
  if (kind === 'openrouter') return process.env.ADMIN_AI_OPENROUTER_API_KEY;
}
