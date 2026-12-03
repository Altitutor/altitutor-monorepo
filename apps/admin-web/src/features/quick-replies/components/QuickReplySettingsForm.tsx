"use client";

import { startTransition, useActionState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Label, Switch } from "@altitutor/ui";
import { quickReplySettingsKey, type QuickReplySettings } from "../settings";
import { saveQuickReplySettings, type QuickReplySettingsSaveState } from "../server/actions";

type ModelOption = { id: string; label: string; unavailable: string | null };

function ModelSelect({ name, label, selection, inheritLabel, profiles }: {
  name: string;
  label: string;
  selection: string | null;
  inheritLabel: string;
  profiles: ModelOption[];
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={name}>{label}</Label>
      <select id={name} name={name} defaultValue={selection ?? ""} className="w-full rounded-md border bg-background px-3 py-2">
        <option value="">{inheritLabel}</option>
        {selection && !profiles.some(({ id }) => id === selection) && (
          <option value={selection}>Saved model unavailable</option>
        )}
        {profiles.map(({ id, label: profileLabel, unavailable }) => (
          <option key={id} value={id} disabled={Boolean(unavailable) && id !== selection}>
            {profileLabel}{unavailable ? ` · ${unavailable}` : ""}
          </option>
        ))}
      </select>
    </div>
  );
}

export function QuickReplySettingsForm({ settings, profiles, staffModelProfileId }: {
  settings: QuickReplySettings;
  profiles: ModelOption[];
  staffModelProfileId: string | null;
}) {
  const queryClient = useQueryClient();
  const [{ message }, action, pending] = useActionState<QuickReplySettingsSaveState, FormData>(async (previous, form) => {
    const result = await saveQuickReplySettings(previous, form);
    await queryClient.invalidateQueries({ queryKey: quickReplySettingsKey });
    return result;
  }, { revision: settings.revision, message: "" });

  const staffModel = profiles.find(({ id }) => id === staffModelProfileId);
  const staffDefaultLabel = staffModel
    ? `Use Staff Chat default · ${staffModel.label}${staffModel.unavailable ? ` · ${staffModel.unavailable}` : ""}`
    : staffModelProfileId ? "Use Staff Chat default · Model unavailable" : "Use Staff Chat default · No model selected";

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
        {!profiles.some(({ unavailable }) => !unavailable) && (
          <p className="text-sm text-muted-foreground">Connect a model provider to generate AI suggestions. Basic rule-based suggestions are available.</p>
        )}
      </div>
      <fieldset disabled={pending} className="space-y-5">
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="quick-replies-enabled">Enable quick replies</Label>
          <Switch id="quick-replies-enabled" name="enabled" defaultChecked={settings.enabled} />
        </div>
        <ModelSelect name="default_model_profile_id" label="Default model" selection={settings.default_model_profile_id} inheritLabel={staffDefaultLabel} profiles={profiles} />
        <div className="space-y-3 border-t pt-4">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="mail-quick-replies-enabled">Enable in Mail</Label>
            <Switch id="mail-quick-replies-enabled" name="mail_enabled" defaultChecked={settings.mail_enabled} />
          </div>
          <ModelSelect name="mail_model_profile_id" label="Mail model" selection={settings.mail_model_profile_id} inheritLabel="Use default model" profiles={profiles} />
        </div>
        <div className="space-y-3 border-t pt-4">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="messages-quick-replies-enabled">Enable in Messages</Label>
            <Switch id="messages-quick-replies-enabled" name="messages_enabled" defaultChecked={settings.messages_enabled} />
          </div>
          <ModelSelect name="messages_model_profile_id" label="Messages model" selection={settings.messages_model_profile_id} inheritLabel="Use default model" profiles={profiles} />
        </div>
      </fieldset>
      <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save quick reply settings"}</Button>
      {message && <p role="status" className="text-sm">{message}</p>}
    </form>
  );
}
