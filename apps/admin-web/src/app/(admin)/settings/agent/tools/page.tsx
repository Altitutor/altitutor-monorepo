import { notFound } from 'next/navigation';
import { SettingsPageHeader } from '@/shared/components';
import { AgentWriteToolSwitch } from '@/features/admin-ai/components/AgentWriteToolSwitch';
import { getAdminAiClient } from '@/features/admin-ai/server/settings';
import { getEnabledAgentWrites } from '@/features/admin-ai/server/write-proposals';
import { agentWriteNames, describeWriteTool } from '@/features/admin-ai/write-tools';

export default async function AgentWriteToolsPage() {
  const client = await getAdminAiClient();
  if (!client) notFound();
  const enabled = await getEnabledAgentWrites(client);
  return (
    <div className="max-w-3xl p-6">
      <SettingsPageHeader title="Write tools" />
      <p className="mb-4 text-sm text-muted-foreground">Enabled tools can propose changes. Every change requires staff approval.</p>
      <ul className="divide-y rounded-lg border">
        {agentWriteNames.map((name) => {
          const { create, noun } = describeWriteTool(name);
          const on = enabled.has(name);
          const label = `${create ? 'Create' : 'Update'} ${noun}`;
          return <AgentWriteToolSwitch key={name} tool={name} label={label} enabled={on} />;
        })}
      </ul>
    </div>
  );
}
