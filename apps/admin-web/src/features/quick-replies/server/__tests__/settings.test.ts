/** @jest-environment node */
import { getChatApiKey, getChatProfiles, getChatProviderKind, getChatSettings } from "@/features/admin-ai/server/settings";
import { resolveQuickReplyProfile } from "../settings";

jest.mock("server-only", () => ({}));
jest.mock("@/features/admin-ai/server/settings", () => ({
  getChatApiKey: jest.fn(),
  getChatProfiles: jest.fn(),
  getChatProviderKind: jest.fn(),
  getChatSettings: jest.fn(),
}));

const client = {} as Parameters<typeof resolveQuickReplyProfile>[0];
const staffProfileId = "10000000-0000-4000-8000-000000000010";
const channelProfileId = "10000000-0000-4000-8000-000000000011";
const provider = {
  id: "10000000-0000-4000-8000-000000000012",
  name: "OpenRouter", base_url: "https://openrouter.ai/api/v1", provider_kind: "chat_completions",
  is_enabled: true, secret_env_var_name: "OPENROUTER_API_KEY",
};
const staffProfile = {
  id: staffProfileId, name: "Staff", model: "openai/model", max_completion_tokens: 400,
  temperature: 0.2, provider,
};
const channelProfile = { ...staffProfile, id: channelProfileId, name: "Channel" };

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(getChatProfiles).mockResolvedValue([staffProfile, channelProfile]);
  jest.mocked(getChatSettings).mockResolvedValue({
    model_profile_id: staffProfileId, system_prompt: "Staff Chat instructions", reasoning_effort: null,
  });
  jest.mocked(getChatProviderKind).mockReturnValue("openrouter");
  jest.mocked(getChatApiKey).mockReturnValue("fixture");
});

it("inherits the configured Staff Chat model only when Quick Replies has no selection", async () => {
  await expect(resolveQuickReplyProfile(client, null)).resolves.toEqual({ profile: staffProfile, kind: "openrouter" });
  await expect(resolveQuickReplyProfile(client, channelProfileId)).resolves.toEqual({ profile: channelProfile, kind: "openrouter" });
  expect(getChatSettings).toHaveBeenCalledTimes(1);
  expect(getChatApiKey).toHaveBeenCalledWith("openrouter");
});

it("falls back to rules when the selected profile is unavailable without using another provider", async () => {
  jest.mocked(getChatProfiles).mockResolvedValueOnce([staffProfile]);
  await expect(resolveQuickReplyProfile(client, channelProfileId)).resolves.toBeNull();
  jest.mocked(getChatApiKey).mockReturnValueOnce(undefined);
  await expect(resolveQuickReplyProfile(client, channelProfileId)).resolves.toBeNull();
  expect(getChatSettings).not.toHaveBeenCalled();
});

it("allows a ChatGPT connection to use its existing OAuth credentials", async () => {
  jest.mocked(getChatProviderKind).mockReturnValue("codex");
  await expect(resolveQuickReplyProfile(client, channelProfileId)).resolves.toEqual({ profile: channelProfile, kind: "codex" });
  expect(getChatApiKey).not.toHaveBeenCalled();
});
