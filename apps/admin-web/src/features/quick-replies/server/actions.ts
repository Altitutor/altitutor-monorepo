"use server";

import { revalidatePath } from "next/cache";
import { getAdminAiClient } from "@/features/admin-ai/server/settings";
import { quickReplySettingsSchema } from "../settings";

export async function saveQuickReplySettings(_previous: string, form: FormData) {
  const client = await getAdminAiClient();
  if (!client) return "Administrator access required.";

  const parsed = quickReplySettingsSchema.safeParse({
    enabled: form.has("enabled"),
    default_model: form.get("default_model"),
    mail_enabled: form.has("mail_enabled"),
    mail_model: form.get("mail_model") || null,
    messages_enabled: form.has("messages_enabled"),
    messages_model: form.get("messages_model") || null,
  });
  if (!parsed.success) return "Select supported quick reply models.";

  const { error } = await client.from("admin_quick_reply_settings")
    .update(parsed.data).eq("id", true).select("id").single();
  if (error) return "Quick reply settings could not be saved.";
  revalidatePath("/settings/agent");
  return "Quick reply settings saved.";
}
