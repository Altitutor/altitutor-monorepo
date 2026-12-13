"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getAdminAiClient, getChatProfiles, getChatProviderKind } from "@/features/admin-ai/server/settings";
import { getQuickReplySettings } from "./settings";
import { quickReplySettingsSchema } from "../settings";

export type QuickReplySettingsSaveState = { revision: string; message: string };

export async function saveQuickReplySettings(previous: QuickReplySettingsSaveState, form: FormData): Promise<QuickReplySettingsSaveState> {
  const client = await getAdminAiClient();
  if (!client) return { ...previous, message: "Administrator access required." };
  const revision = z.uuid().safeParse(previous.revision);

  const parsed = quickReplySettingsSchema.safeParse({
    enabled: form.has("enabled"),
    default_model_profile_id: form.get("default_model_profile_id") || null,
    mail_enabled: form.has("mail_enabled"),
    mail_model_profile_id: form.get("mail_model_profile_id") || null,
    messages_enabled: form.has("messages_enabled"),
    messages_model_profile_id: form.get("messages_model_profile_id") || null,
  });
  if (!parsed.success || !revision.success) return { ...previous, message: "Select supported quick reply models." };

  const current = await getQuickReplySettings(client).catch(() => null);
  if (!current) return { ...previous, message: "Quick reply settings could not be loaded." };
  if (current.revision !== revision.data) return { ...previous, message: "Settings changed in another session. Reload this page and try again." };
  const modelFields = ["default_model_profile_id", "mail_model_profile_id", "messages_model_profile_id"] as const;
  const selectedIds = modelFields.flatMap((field) => {
    const id = parsed.data[field];
    return id && id !== current[field] ? [id] : [];
  });
  if (selectedIds.length) {
    const profiles = await getChatProfiles(client).catch(() => null);
    if (!profiles) return { ...previous, message: "Model profiles are temporarily unavailable." };
    if (selectedIds.some((id) => !profiles.some((profile) => profile.id === id && getChatProviderKind(profile.provider)))) {
      return { ...previous, message: "Select supported quick reply models." };
    }
  }

  const { data, error } = await client.from("admin_quick_reply_settings")
    .update(parsed.data).eq("id", true).eq("revision", revision.data).select("revision").maybeSingle();
  if (error) return { ...previous, message: "Quick reply settings could not be saved." };
  if (!data) return { ...previous, message: "Settings changed in another session. Reload this page and try again." };
  revalidatePath("/settings/agent");
  return { revision: data.revision, message: "Quick reply settings saved." };
}
