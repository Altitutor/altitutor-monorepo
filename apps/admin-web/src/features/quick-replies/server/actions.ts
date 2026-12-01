"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getAdminAiClient } from "@/features/admin-ai/server/settings";
import { quickReplySettingsSchema } from "../settings";

export type QuickReplySettingsSaveState = { revision: string; message: string };

export async function saveQuickReplySettings(previous: QuickReplySettingsSaveState, form: FormData): Promise<QuickReplySettingsSaveState> {
  const client = await getAdminAiClient();
  if (!client) return { ...previous, message: "Administrator access required." };
  const revision = z.uuid().safeParse(previous.revision);

  const parsed = quickReplySettingsSchema.safeParse({
    enabled: form.has("enabled"),
    default_model: form.get("default_model"),
    mail_enabled: form.has("mail_enabled"),
    mail_model: form.get("mail_model") || null,
    messages_enabled: form.has("messages_enabled"),
    messages_model: form.get("messages_model") || null,
  });
  if (!parsed.success || !revision.success) return { ...previous, message: "Select supported quick reply models." };

  const { data, error } = await client.from("admin_quick_reply_settings")
    .update(parsed.data).eq("id", true).eq("revision", revision.data).select("revision").maybeSingle();
  if (error) return { ...previous, message: "Quick reply settings could not be saved." };
  if (!data) return { ...previous, message: "Settings changed in another session. Reload this page and try again." };
  revalidatePath("/settings/agent");
  return { revision: data.revision, message: "Quick reply settings saved." };
}
