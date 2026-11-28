import { notFound } from 'next/navigation';
import { Button } from '@altitutor/ui';
import { SettingsPageHeader } from '@/shared/components';
import { toggleAgentWrite } from '@/features/admin-ai/server/actions';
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
          return (
            <li key={name} className="flex items-center justify-between gap-3 p-3">
              <span className="text-sm font-medium">{label}</span>
              <form action={toggleAgentWrite} className="flex items-center gap-3">
                <input name="tool" type="hidden" value={name} />
                <input name="enabled" type="hidden" value={String(!on)} />
                <span className="text-xs text-muted-foreground">{on ? 'Enabled' : 'Disabled'}</span>
                <Button size="sm" variant="outline" aria-label={`${on ? 'Disable' : 'Enable'} ${label}`}>{on ? 'Disable' : 'Enable'}</Button>
              </form>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
