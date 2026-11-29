import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getAgentWriteProposals } from '@/features/admin-ai/server/write-proposals';
import { agentReasoningOptions, reasoningEffortSchema } from '@/features/admin-ai/reasoning';
import { AdminChat } from '@/features/admin-ai/components/AdminChat';
import { getConnectedCodexProviders } from '@/features/admin-ai/server/codex-model';
import { getAdminAiClient, getChatApiKey, getChatProfiles, getChatProviderKind, getChatSettings, isCodexChatEnabled } from '@/features/admin-ai/server/settings';
import { getChatThread, listChatThreads } from '@/features/admin-ai/server/threads';

export default async function AgentPage({
  searchParams,
}: {
  searchParams: Promise<{ thread?: string | string[]; draft?: string | string[] }>;
}) {
  const client = await getAdminAiClient();
  if (!client) notFound();
  const { thread, draft } = await searchParams;
  const parsed = z.uuid().safeParse(thread ?? draft);
  if ((thread || draft) && !parsed.success) notFound();

  const [existing, threads, settings, profiles, connected, proposals] = await Promise.all([
    parsed.success ? getChatThread(client, parsed.data) : null,
    listChatThreads(client),
    getChatSettings(client),
    getChatProfiles(client),
    isCodexChatEnabled() ? getConnectedCodexProviders() : new Set<string>(),
    parsed.success ? getAgentWriteProposals(client, parsed.data) : [],
  ]);
  if (thread && !existing) notFound();

  const id = existing?.id ?? parsed.data ?? randomUUID();
  const models = profiles.flatMap(({ id, name, model, provider }) => {
    const kind = getChatProviderKind(provider);
    const available = kind === 'codex' ? connected.has(provider.id) : Boolean(getChatApiKey(kind));
    return available ? [{ id, name, reasoningOptions: agentReasoningOptions(kind, model) }] : [];
  });
  return <AdminChat
    key={id}
    id={id}
    initialMessages={existing?.messages ?? []}
    threads={threads}
    proposals={proposals}
    hasThread={Boolean(existing)}
    archived={Boolean(existing?.archived_at)}
    models={models}
    selectedModel={existing?.model_profile_id ?? null}
    defaultReasoning={reasoningEffortSchema.safeParse(settings.reasoning_effort).data ?? null}
    defaultModel={models.find((model) => model.id === settings.model_profile_id)}
  />;
}
