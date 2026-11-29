'use client';

import { startTransition, useActionState, useState } from 'react';
import { Button, Label, Textarea } from '@altitutor/ui';
import { reasoningEffortSchema, reasoningLabels, type AgentReasoningEffort } from '../reasoning';
import { defaultAgentSystemPrompt } from '../system-prompt';
import { saveAdminAiSettings } from '../server/actions';

export function AiSettingsForm({
  settings,
  profiles,
}: {
  settings: { model_profile_id: string | null; system_prompt: string; reasoning_effort: string | null };
  profiles: { id: string; label: string; unavailable: string | null; reasoningOptions: readonly AgentReasoningEffort[] }[];
}) {
  const [message, action, pending] = useActionState(saveAdminAiSettings, '');
  const [prompt, setPrompt] = useState(settings.system_prompt);
  const [selected, setSelected] = useState(profiles.find(({ id }) => id === settings.model_profile_id)?.id ?? '');
  const [effort, setEffort] = useState<AgentReasoningEffort | ''>(reasoningEffortSchema.safeParse(settings.reasoning_effort).data ?? '');
  const options = profiles.find(({ id }) => id === selected)?.reasoningOptions ?? [];
  const defaultEffort = effort && options.includes(effort) ? effort : '';
  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      startTransition(() => action(form));
    }} className="space-y-5 rounded-lg border bg-card p-5">
      <div className="space-y-2">
        <Label htmlFor="chat-model">Chat model</Label>
        <select id="chat-model" name="model_profile_id" value={selected} onChange={(event) => { setSelected(event.target.value); setEffort(''); }} className="w-full rounded-md border bg-background px-3 py-2">
          <option value="">Chat disabled</option>
          {profiles.map(({ id, label, unavailable }) => (
            <option key={id} value={id} disabled={Boolean(unavailable) && id !== selected}>
              {label}{unavailable ? ` · ${unavailable}` : ''}
            </option>
          ))}
        </select>
        <p className="text-sm text-muted-foreground">Choose a model that supports tool calling.</p>
        {settings.model_profile_id && !selected && <p role="status">The selected model is unavailable. Choose another to enable chat.</p>}
      </div>
      {options.length > 0 && (
        <div className="space-y-2">
          <Label htmlFor="chat-reasoning">Default reasoning</Label>
          <select id="chat-reasoning" name="reasoning_effort" value={defaultEffort}
            onChange={(event) => setEffort(reasoningEffortSchema.safeParse(event.target.value).data ?? '')}
            className="w-full rounded-md border bg-background px-3 py-2">
            <option value="">Model default</option>
            {options.map((option) => <option key={option} value={option}>{reasoningLabels[option]}</option>)}
          </select>
          <p className="text-sm text-muted-foreground">Applies to new chats that use the default model.</p>
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor="chat-system-prompt">System prompt</Label>
        <Textarea id="chat-system-prompt" name="system_prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} required maxLength={8000} rows={7} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">Applies to new replies after you save.</p>
          <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setPrompt(defaultAgentSystemPrompt)}>
            Use Altitutor default
          </Button>
        </div>
      </div>
      <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save settings'}</Button>
      {message && <p role="status" className="text-sm">{message}</p>}
    </form>
  );
}
