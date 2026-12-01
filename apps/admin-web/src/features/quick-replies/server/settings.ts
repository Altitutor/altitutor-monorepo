import "server-only";

import type { getAdminAiClient } from "@/features/admin-ai/server/settings";
import { quickReplySettingsSchema } from "../settings";

export async function getQuickReplySettings(client: NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>) {
  const { data, error } = await client.from("admin_quick_reply_settings")
    .select("enabled, default_model, mail_enabled, mail_model, messages_enabled, messages_model")
    .eq("id", true)
    .single();
  if (error) throw error;
  return quickReplySettingsSchema.parse(data);
}
