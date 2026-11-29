import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SettingsPageHeader } from '@/shared/components';
import { agentReasoningOptions } from '@/features/admin-ai/reasoning';
import { AiSettingsForm } from '@/features/admin-ai/components/AiSettingsForm';
import { getConnectedCodexProviders } from '@/features/admin-ai/server/codex-model';
import { getAdminAiClient, getChatApiKey, getChatProfiles, getChatProviderKind, getChatSettings, isCodexChatEnabled } from '@/features/admin-ai/server/settings';

export default async function AiSettingsPage() {
  const client = await getAdminAiClient();
  if (!client) notFound();
  const [settings, profiles] = await Promise.all([getChatSettings(client), getChatProfiles(client)]);

  const connectedCodexProviders = isCodexChatEnabled() ? await getConnectedCodexProviders() : new Set<string>();

  return (
    <div className="max-w-3xl space-y-6 p-6">
      <SettingsPageHeader title="Agent" />
      <AiSettingsForm
        settings={settings}
        profiles={profiles.flatMap(({ id, name, model, provider }) => {
          const kind = getChatProviderKind(provider);
          if (!kind) return [];
          const unavailable = kind === 'codex'
            ? (connectedCodexProviders.has(provider.id) ? null : 'Connect ChatGPT')
            : (getChatApiKey(kind) ? null : 'API key required');
          return [{ id, label: `${name} · ${provider.name}`, unavailable, reasoningOptions: agentReasoningOptions(kind, model) }];
        })}
      />
      <p className="text-sm text-muted-foreground">
        {isCodexChatEnabled() ? 'Connect ChatGPT or manage model profiles in ' : 'Manage shared providers and model profiles in '}
        <Link className="underline" href="/settings/ai-models">Model providers</Link>.
      </p>
    </div>
  );
}
