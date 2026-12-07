/**
 * @jest-environment node
 */
import { GET, POST } from "../route";
import { getAdminAiClient } from "@/features/admin-ai/server/settings";
import { loadQuickReplyContext } from "@/features/quick-replies/server/context";
import { getQuickReplySettings, resolveQuickReplyProfile } from "@/features/quick-replies/server/settings";
import { reconcileFollowThrough } from "@/features/quick-replies/server/follow-through";
import { interpretThread } from "@/features/quick-replies/server/interpret";

jest.mock("@/features/admin-ai/server/settings", () => ({ getAdminAiClient: jest.fn() }));
jest.mock("@/features/quick-replies/server/settings", () => ({ getQuickReplySettings: jest.fn(), resolveQuickReplyProfile: jest.fn().mockResolvedValue(null) }));
jest.mock("@/features/quick-replies/server/context", () => ({ loadQuickReplyContext: jest.fn() }));
jest.mock("@/features/quick-replies/server/interpret", () => ({ interpretThread: jest.fn() }));
jest.mock("@/features/quick-replies/server/generations", () => ({ generateOnce: jest.fn() }));
jest.mock("@/features/quick-replies/server/follow-through", () => ({ reconcileFollowThrough: jest.fn().mockResolvedValue([]) }));

const target = { kind: "email", id: "fictional-thread" };
const messagesTarget = { kind: "contact", id: "10000000-0000-4000-8000-000000000011" };
const settings = {
  revision: "10000000-0000-4000-8000-000000000012",
  enabled: true,
  default_model_profile_id: "10000000-0000-4000-8000-000000000014",
  mail_enabled: true,
  mail_model_profile_id: null,
  messages_enabled: true,
  messages_model_profile_id: "10000000-0000-4000-8000-000000000015",
} as const;
const context = {
  source: { kind: "email" as const, id: "incoming" },
  outboundId: null,
  recentOutboundIds: [],
  procedures: [],
  messages: [{ id: "incoming", direction: "inbound" as const, text: "Can we book a trial?", at: "2026-12-02T08:30:00Z" }],
  students: [],
  sessions: [],
  enquiry: { eligible: true, journeyId: null, trialBooked: false },
  studentIds: [],
  parentIds: [],
  contactId: null,
  meetingContact: null,
  meetingOptions: [],
};

function request(input: object) {
  return new Request("http://localhost/api/quick-replies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getAdminAiClient).mockResolvedValue({} as NonNullable<Awaited<ReturnType<typeof getAdminAiClient>>>);
  jest.mocked(getQuickReplySettings).mockResolvedValue(settings);
  jest.mocked(loadQuickReplyContext).mockResolvedValue(context);
  jest.mocked(interpretThread).mockResolvedValue({
    action: { kind: "enquiry", studentId: null, sessionId: null },
    reply: "We’d be happy to organise a trial.",
    followThrough: [],
  });
});

it("returns neither thread data nor a model call to a caller without AdminStaff access", async () => {
  jest.mocked(getAdminAiClient).mockResolvedValue(null);
  const response = await POST(request({ target, includeReply: true }));
  expect(response.status).toBe(403);
  expect((await GET()).status).toBe(403);
  expect(getQuickReplySettings).not.toHaveBeenCalled();
  expect(loadQuickReplyContext).not.toHaveBeenCalled();
  expect(interpretThread).not.toHaveBeenCalled();
});

it("uses the verified message as the source for an action and keeps the response private", async () => {
  const response = await POST(request({ target, includeReply: true }));
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  await expect(response.json()).resolves.toMatchObject({
    action: { kind: "enquiry", source: { kind: "email", id: "incoming" } },
    reply: "Hi,\n\nWe’d be happy to organise a trial.",
  });
});

it("uses a typed draft for the action without generating a replacement draft or follow-through card", async () => {
  const response = await POST(request({ target, includeReply: true, draft: "I'll book the trial." }));
  expect(resolveQuickReplyProfile).toHaveBeenCalledWith(expect.anything(), settings.default_model_profile_id);
  expect(interpretThread).toHaveBeenCalledWith(context, "I'll book the trial.", { channel: "mail", selection: null }, expect.any(Function));
  await expect(response.json()).resolves.toMatchObject({ reply: null, followThrough: [] });
});


it("keeps an action on a read inbound thread while leaving the composer preview empty", async () => {
  const response = await POST(request({ target, includeReply: false }));
  await expect(response.json()).resolves.toMatchObject({
    action: { kind: "enquiry", source: { kind: "email", id: "incoming" } },
    reply: null,
  });
});

it("turns off both channels before reading threads or reconciling promises", async () => {
  jest.mocked(getQuickReplySettings).mockResolvedValue({ ...settings, enabled: false });
  for (const disabledTarget of [target, messagesTarget]) {
    const response = await POST(request({ target: disabledTarget, includeReply: true, draft: "A draft" }));
    await expect(response.json()).resolves.toEqual({ reply: null, action: null, followThrough: [] });
  }
  expect(loadQuickReplyContext).not.toHaveBeenCalled();
  expect(reconcileFollowThrough).not.toHaveBeenCalled();
  expect(interpretThread).not.toHaveBeenCalled();
});

it("resolves only the Messages override when Mail alone is disabled", async () => {
  jest.mocked(getQuickReplySettings).mockResolvedValue({ ...settings, mail_enabled: false });
  const configuration = await GET();
  await expect(configuration.json()).resolves.toEqual({
    revision: settings.revision,
    mail: { enabled: false, modelProfileId: settings.default_model_profile_id },
    messages: { enabled: true, modelProfileId: settings.messages_model_profile_id },
  });
  const disabled = await POST(request({ target, includeReply: true }));
  await expect(disabled.json()).resolves.toMatchObject({ reply: null, action: null });
  jest.mocked(interpretThread).mockResolvedValue({
    action: null, reply: "Hi Sam,\n\nThanks for reaching out!\n\nHow can we help?\n\nKind regards,\nThe staff team", followThrough: [],
  });
  const enabled = await POST(request({ target: messagesTarget, includeReply: true }));
  await expect(enabled.json()).resolves.toMatchObject({ reply: "Thanks for reaching out! How can we help?" });
  expect(resolveQuickReplyProfile).toHaveBeenCalledTimes(1);
  expect(resolveQuickReplyProfile).toHaveBeenCalledWith(expect.anything(), settings.messages_model_profile_id);
  expect(interpretThread).toHaveBeenCalledTimes(1);
  expect(interpretThread).toHaveBeenCalledWith(context, "", { channel: "messages", selection: null }, expect.any(Function));
});

it("fails closed if quick reply settings cannot be read", async () => {
  jest.mocked(getQuickReplySettings).mockRejectedValue(new Error("unavailable"));
  expect((await GET()).status).toBe(503);
  expect((await POST(request({ target, includeReply: true }))).status).toBe(503);
  expect(loadQuickReplyContext).not.toHaveBeenCalled();
});

it("requires an open composer to refresh stale settings before reading correspondence", async () => {
  const staleRevision = "10000000-0000-4000-8000-000000000013";
  const response = await POST(request({ target, includeReply: true, settingsRevision: staleRevision }));
  expect(response.status).toBe(409);
  expect(loadQuickReplyContext).not.toHaveBeenCalled();
  expect(interpretThread).not.toHaveBeenCalled();
});

it("formats even a model email with its own headers and closing as an editable body", async () => {
  jest.mocked(interpretThread).mockResolvedValue({
    action: null, followThrough: [],
    reply: "Subject: Trial lessons\nHi Sam,\n\nThanks for getting in touch.\n\nWhich year level?\n\nKind regards,\nThe staff team",
  });
  const response = await POST(request({ target, includeReply: true }));
  await expect(response.json()).resolves.toMatchObject({ reply: "Hi,\n\nThanks for getting in touch.\n\nWhich year level?" });
});
