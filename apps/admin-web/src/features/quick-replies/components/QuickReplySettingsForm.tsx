"use client";

import { startTransition, useActionState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Label, Switch } from "@altitutor/ui";
import { quickReplyModelSchema, quickReplyModels, quickReplySettingsKey, type QuickReplyModel, type QuickReplySettings } from "../settings";
import { saveQuickReplySettings, type QuickReplySettingsSaveState } from "../server/actions";

function ModelSelect({ name, label, model }: {
  name: string;
  label: string;
  model: QuickReplyModel | null;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <select id={name} name={name} defaultValue={model ?? ""} className="w-full rounded-md border bg-background px-3 py-2">
        {name !== "default_model" && <option value="">Use default model</option>}
        {quickReplyModelSchema.options.map((option) => (
          <option key={option} value={option}>{quickReplyModels[option]}</option>
        ))}
      </select>
    </div>
  );
}

export function QuickReplySettingsForm({ settings, aiAvailable }: {
  settings: QuickReplySettings;
  aiAvailable: boolean;
}) {
  const queryClient = useQueryClient();
  const [{ message }, action, pending] = useActionState<QuickReplySettingsSaveState, FormData>(async (previous, form) => {
    const result = await saveQuickReplySettings(previous, form);
    await queryClient.invalidateQueries({ queryKey: quickReplySettingsKey });
    return result;
  }, { revision: settings.revision, message: "" });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        startTransition(() => action(form));
      }}
      className="space-y-5 rounded-lg border bg-card p-5"
      aria-labelledby="quick-replies-heading"
    >
      <div className="space-y-1">
        <h2 id="quick-replies-heading" className="text-base font-semibold">Quick replies</h2>
        <p className="text-sm text-muted-foreground">Control suggested replies and actions in Mail and Messages. Turning quick replies off here pauses them in both channels.</p>
        {!aiAvailable && <p className="text-sm text-muted-foreground">The server API key is missing. Only basic rule-based suggestions are available.</p>}
      </div>
      <fieldset disabled={pending} className="space-y-5">
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="quick-replies-enabled">Enable quick replies</Label>
          <Switch id="quick-replies-enabled" name="enabled" defaultChecked={settings.enabled} />
        </div>
        <ModelSelect name="default_model" label="Default model" model={settings.default_model} />
        <div className="space-y-3 border-t pt-4">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="mail-quick-replies-enabled">Enable in Mail</Label>
            <Switch id="mail-quick-replies-enabled" name="mail_enabled" defaultChecked={settings.mail_enabled} />
          </div>
          <ModelSelect name="mail_model" label="Mail model" model={settings.mail_model} />
        </div>
        <div className="space-y-3 border-t pt-4">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="messages-quick-replies-enabled">Enable in Messages</Label>
            <Switch id="messages-quick-replies-enabled" name="messages_enabled" defaultChecked={settings.messages_enabled} />
          </div>
          <ModelSelect name="messages_model" label="Messages model" model={settings.messages_model} />
        </div>
      </fieldset>
      <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save quick reply settings"}</Button>
      {message && <p role="status" className="text-sm">{message}</p>}
    </form>
  );
}
