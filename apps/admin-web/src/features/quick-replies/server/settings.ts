import "server-only";

import { getChatApiKey, getChatProfiles, getChatProviderKind, getChatSettings, type getAdminAiClient } from "@/features/admin-ai/server/settings";
import { quickReplySettingsSnapshotSchema } from "../settings";

export async function getQuickReplySettings(client: NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>) {
  const { data, error } = await client.from("admin_quick_reply_settings")
    .select("revision, enabled, default_model_profile_id, mail_enabled, mail_model_profile_id, messages_enabled, messages_model_profile_id")
    .eq("id", true)
    .single();
  if (error) throw error;
  return quickReplySettingsSnapshotSchema.parse(data);
}

type AdminClient = NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>;

export async function resolveQuickReplyProfile(client: AdminClient, selection: string | null) {
  const id = selection ?? (await getChatSettings(client)).model_profile_id;
  if (!id) return null;
  const profile = (await getChatProfiles(client)).find((option) => option.id === id);
  if (!profile) return null;
  const kind = getChatProviderKind(profile.provider);
  return kind && (kind === "codex" || getChatApiKey(kind)) ? { profile, kind } as const : null;
}
