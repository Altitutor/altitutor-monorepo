import { z } from "zod";
import type { ThreadTarget } from "./suggestions";

export const quickReplyModelSchema = z.enum(["gpt-6-luna", "gpt-6.1-terra"]);
export type QuickReplyModel = z.infer<typeof quickReplyModelSchema>;

export const quickReplyModels: Record<QuickReplyModel, string> = {
  "gpt-6-luna": "GPT-6 Luna",
  "gpt-6.1-terra": "GPT-6.1 Terra",
};

export const quickReplySettingsSchema = z.object({
  enabled: z.boolean(),
  default_model: quickReplyModelSchema,
  mail_enabled: z.boolean(),
  mail_model: quickReplyModelSchema.nullable(),
  messages_enabled: z.boolean(),
  messages_model: quickReplyModelSchema.nullable(),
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
      model: settings.mail_model ?? settings.default_model,
    },
    messages: {
      enabled: settings.enabled && settings.messages_enabled,
      model: settings.messages_model ?? settings.default_model,
    },
  };
}
