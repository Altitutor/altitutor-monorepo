import { z } from "zod";
import type { ThreadTarget } from "./suggestions";

export const quickReplySettingsSchema = z.object({
  enabled: z.boolean(),
  default_model_profile_id: z.uuid().nullable(),
  mail_enabled: z.boolean(),
  mail_model_profile_id: z.uuid().nullable(),
  messages_enabled: z.boolean(),
  messages_model_profile_id: z.uuid().nullable(),
});
export const quickReplySettingsSnapshotSchema = quickReplySettingsSchema.extend({ revision: z.uuid() });
export type QuickReplySettings = z.infer<typeof quickReplySettingsSnapshotSchema>;

export type QuickReplyChannel = "mail" | "messages";
export const quickReplySettingsKey = ["quick-reply-settings"] as const;
export type QuickReplyConfiguration = ReturnType<typeof effectiveQuickReplySettings>;

export function quickReplyChannel(target: ThreadTarget): QuickReplyChannel {
  return target.kind === "email" ? "mail" : "messages";
}

export function effectiveQuickReplySettings(settings: QuickReplySettings) {
  return {
    revision: settings.revision,
    mail: {
      enabled: settings.enabled && settings.mail_enabled,
      modelProfileId: settings.mail_model_profile_id ?? settings.default_model_profile_id,
    },
    messages: {
      enabled: settings.enabled && settings.messages_enabled,
      modelProfileId: settings.messages_model_profile_id ?? settings.default_model_profile_id,
    },
  };
}
