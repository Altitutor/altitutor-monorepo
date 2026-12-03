import Link from 'next/link';
import { notFound } from 'next/navigation';
import { QuickReplySettingsForm } from '@/features/quick-replies/components/QuickReplySettingsForm';
import { getQuickReplySettings } from '@/features/quick-replies/server/settings';
import { SettingsPageHeader } from '@/shared/components';
import { agentReasoningOptions } from '@/features/admin-ai/reasoning';
import { AiSettingsForm } from '@/features/admin-ai/components/AiSettingsForm';
import { getConnectedCodexProviders } from '@/features/admin-ai/server/codex-model';
import { getAdminAiClient, getChatApiKey, getChatProfiles, getChatProviderKind, getChatSettings } from '@/features/admin-ai/server/settings';

export default async function AiSettingsPage() {
  const client = await getAdminAiClient();
  if (!client) notFound();
  const [settings, profiles, quickReplies] = await Promise.all([
    getChatSettings(client), getChatProfiles(client), getQuickReplySettings(client).catch(() => null),
  ]);

  const connectedCodexProviders = await getConnectedCodexProviders();

  const modelOptions = profiles.flatMap(({ id, name, model, provider }) => {
    const kind = getChatProviderKind(provider);
    if (!kind) return [];
    const unavailable = kind === 'codex'
      ? (connectedCodexProviders.has(provider.id) ? null : 'Connect ChatGPT')
      : (getChatApiKey(kind) ? null : 'API key required');
    return [{ id, label: `${name} · ${provider.name}`, unavailable, reasoningOptions: agentReasoningOptions(kind, model) }];
  });

  return (
    <div className="max-w-3xl space-y-6 p-6">
      <SettingsPageHeader title="Agent" />
      <AiSettingsForm
        settings={settings}
        profiles={modelOptions}
      />
      <p className="text-sm text-muted-foreground">
        Connect ChatGPT or manage model profiles in{' '}
        <Link className="underline" href="/settings/ai-models">Model providers</Link>.
      </p>
      {quickReplies ? (
        <QuickReplySettingsForm
          settings={quickReplies}
          profiles={modelOptions}
          staffModelProfileId={settings.model_profile_id}
        />
      ) : (
        <p className="text-sm text-muted-foreground" role="status">Quick reply settings are temporarily unavailable.</p>
      )}
    </div>
  );
}
