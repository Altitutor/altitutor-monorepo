import 'server-only';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createCodexChatModel } from './codex-model';
import { getChatApiKey, type getChatProfiles, type getChatProviderKind } from './settings';

type ModelProfile = Awaited<ReturnType<typeof getChatProfiles>>[number];
type ProviderKind = NonNullable<ReturnType<typeof getChatProviderKind>>;

export async function createAdminAiModel(profile: ModelProfile, kind: ProviderKind, instructions: string) {
  if (kind === 'codex') return createCodexChatModel(profile.provider.id, profile.model, instructions).catch(() => null);
  const apiKey = getChatApiKey(kind);
  if (!apiKey) return null;
  if (kind === 'openai') return createOpenAI({ apiKey }).responses(profile.model);
  return createOpenAICompatible({ name: 'openrouter', baseURL: 'https://openrouter.ai/api/v1', apiKey }).chatModel(profile.model);
}
