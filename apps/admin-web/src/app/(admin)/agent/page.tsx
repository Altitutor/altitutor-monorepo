import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { AdminChat } from '@/features/admin-ai/components/AdminChat';
import { getConnectedCodexProviders } from '@/features/admin-ai/server/codex-model';
import { getAdminAiClient, getChatApiKey, getChatProfiles, getChatProviderKind, getChatSettings, isCodexChatEnabled } from '@/features/admin-ai/server/settings';
import { getChatThread, listChatThreads } from '@/features/admin-ai/server/threads';

export default async function AgentPage({
  searchParams,
}: {
  searchParams: Promise<{ thread?: string | string[] }>;
}) {
  const client = await getAdminAiClient();
  if (!client) notFound();
  const { thread } = await searchParams;
  const parsed = z.uuid().safeParse(thread);
  if (thread && !parsed.success) notFound();

  const [existing, threads, settings, profiles, connected] = await Promise.all([
    parsed.success ? getChatThread(client, parsed.data) : null,
    listChatThreads(client),
    getChatSettings(client),
    getChatProfiles(client),
    isCodexChatEnabled() ? getConnectedCodexProviders() : new Set<string>(),
  ]);
  if (parsed.success && !existing) notFound();

  const id = existing?.id ?? randomUUID();
  const models = profiles.flatMap(({ id, name, provider }) => {
    const kind = getChatProviderKind(provider);
    const available = kind === 'codex' ? connected.has(provider.id) : Boolean(getChatApiKey(kind));
    return available ? [{ id, name }] : [];
  });
  return <AdminChat
    key={id}
    id={id}
    initialMessages={existing?.messages ?? []}
    threads={threads}
    hasThread={Boolean(existing)}
    archived={Boolean(existing?.archived_at)}
    models={models}
    selectedModel={existing?.model_profile_id ?? null}
    defaultModel={models.find((model) => model.id === settings.model_profile_id)}
  />;
}
