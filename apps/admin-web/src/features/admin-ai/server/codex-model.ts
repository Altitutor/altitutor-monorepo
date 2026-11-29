import 'server-only';
import { createOpenAI } from '@ai-sdk/openai';
import { CODEX_BASE_URL, getFreshCodexTokens } from '@altitutor/shared/ucat/codex-oauth/server';
import { getServerSupabaseAdmin } from '@/shared/lib/supabase/server';

export async function getConnectedCodexProviders() {
  const { data, error } = await getServerSupabaseAdmin()
    .from('ucat_ai_generation_oauth_accounts')
    .select('provider_id')
    .eq('status', 'connected');
  if (error) throw error;
  return new Set(data.map(({ provider_id }) => provider_id));
}

export function codexResponsesFetch(instructions: string): typeof fetch {
  return async (_input, init) => {
    if (typeof init?.body !== 'string') throw new Error('Expected a Codex Responses request');
    const body = JSON.parse(init.body) as {
      input: { id?: string; type?: string }[];
      include?: string[];
      max_output_tokens?: number;
    };
    // Codex requires stateless streaming. Retain call_id so tool results match their calls.
    delete body.max_output_tokens;
    const input = body.input.filter((item) => item.type !== 'item_reference');
    for (const item of input) delete item.id;
    return fetch(`${CODEX_BASE_URL}/responses`, {
      ...init,
      redirect: 'error',
      body: JSON.stringify({
        ...body,
        input,
        instructions,
        stream: true,
        store: false,
        include: [...new Set([...(body.include ?? []), 'reasoning.encrypted_content'])],
      }),
    });
  };
}

export async function createCodexChatModel(providerId: string, model: string, instructions: string) {
  const { accessToken, accountId } = await getFreshCodexTokens(getServerSupabaseAdmin(), providerId);
  return createOpenAI({
    apiKey: accessToken,
    baseURL: CODEX_BASE_URL,
    headers: {
      'ChatGPT-Account-Id': accountId,
      'OpenAI-Beta': 'responses=experimental',
      originator: 'altitutor-staff-chat',
    },
    fetch: codexResponsesFetch(instructions),
  }).responses(model);
}
