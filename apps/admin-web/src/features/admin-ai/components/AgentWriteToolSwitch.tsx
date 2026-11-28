'use client';

import { useState, useTransition } from 'react';
import { Label, Switch } from '@altitutor/ui';
import { toggleAgentWrite } from '../server/actions';
import type { AgentWriteName } from '../write-tools';

export function AgentWriteToolSwitch({ tool, label, enabled }: {
  tool: AgentWriteName;
  label: string;
  enabled: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState('');
  const id = `agent-tool-${tool}`;

  function change(checked: boolean) {
    setError('');
    startTransition(async () => {
      const form = new FormData();
      form.set('tool', tool);
      form.set('enabled', String(checked));
      try {
        await toggleAgentWrite(form);
      } catch {
        setError('Could not save this setting.');
      }
    });
  }

  return (
    <li className="flex items-center justify-between gap-3 p-3">
      <div>
        <Label htmlFor={id}>{label}</Label>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
      <Switch id={id} checked={enabled} disabled={pending} onCheckedChange={change} />
    </li>
  );
}
