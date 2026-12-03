/**
 * @jest-environment node
 */
import { generateText, streamText } from "ai";
import { createAdminAiModel } from "@/features/admin-ai/server/model";
import { interpretThread } from "../interpret";

jest.mock("server-only", () => ({}));
jest.mock("ai", () => ({ generateText: jest.fn(), streamText: jest.fn(), Output: { object: (input: object) => input } }));
jest.mock("@/features/admin-ai/server/model", () => ({ createAdminAiModel: jest.fn() }));

const student = { id: "student", name: "Alice Reader" };
const context: Parameters<typeof interpretThread>[0] = {
  source: { kind: "message", id: "incoming" },
  outboundId: null,
  recentOutboundIds: [],
  messages: [{
    id: "incoming", direction: "inbound", text: "I can't attend class tomorrow.",
    at: "2027-04-03T13:45:00Z",
  }],
  students: [student],
  sessions: [{
    id: "monday", studentId: student.id, startsAt: "2027-04-05T08:00:00Z",
    subject: "Methods", absenceRecorded: false, replacementAt: null,
  }],
  procedures: [],
  studentIds: [student.id],
  parentIds: [],
  contactId: null,
  meetingContact: null,
  meetingOptions: [],
  enquiry: null,
};
const profile = {
  id: "10000000-0000-4000-8000-000000000020",
  name: "Shared Luna",
  model: "gpt-6-luna",
  temperature: 0.3,
  max_completion_tokens: 700,
  provider: {
    id: "10000000-0000-4000-8000-000000000021", name: "OpenAI", base_url: "https://api.openai.com/v1",
    provider_kind: "chat_completions", is_enabled: true, secret_env_var_name: "OPENAI_API_KEY",
  },
};
const selection = { profile, kind: "openai" } as const;
const settings = { channel: "messages", selection } as const;
const direct: Parameters<typeof interpretThread>[3] = (_input, request) => request();
const sdkModel = {} as NonNullable<Awaited<ReturnType<typeof createAdminAiModel>>>;

beforeEach(() => jest.mocked(createAdminAiModel).mockResolvedValue(sdkModel));
afterEach(() => jest.clearAllMocks());

it("resolves tomorrow as an Adelaide calendar date across daylight-saving rollover", async () => {
  const result = await interpretThread(context, "", { ...settings, selection: null }, direct);
  expect(result.action).toMatchObject({ studentId: student.id, sessionId: "monday" });
  expect(generateText).not.toHaveBeenCalled();
});

it("uses one bounded structured call and leaves recipient addresses out of the model input", async () => {
  const output = { reply: null, action: null, followThrough: [] };
  jest.mocked(generateText).mockResolvedValue({ output } as Awaited<ReturnType<typeof generateText>>);
  const result = await interpretThread({
    ...context,
    replyAddress: "family@example.test",
    messages: [{ ...context.messages[0], recipients: ["family@example.test"] }],
  }, "", settings, direct);
  expect(result).toEqual(output);
  expect(generateText).toHaveBeenCalledTimes(1);
  const request = jest.mocked(generateText).mock.calls[0][0];
  expect(request).toMatchObject({
    model: sdkModel, maxRetries: 0, maxOutputTokens: 500,
    providerOptions: { openai: { store: false, reasoningEffort: "none" } },
  });
  expect(request.tools).toBeUndefined();
  expect(request.prompt).not.toContain("family@example.test");
});


it("leaves an unqualified model-selected sibling unresolved", async () => {
  const output = {
    reply: null, action: { kind: "absence", studentId: student.id, sessionId: "monday" }, followThrough: [],
  };
  jest.mocked(generateText).mockResolvedValue({ output } as Awaited<ReturnType<typeof generateText>>);
  const result = await interpretThread({
    ...context, students: [student, { id: "sibling", name: "Bob Reader" }],
  }, "", settings, direct);
  expect(result.action).toMatchObject({ kind: "absence", studentId: null, sessionId: null });
});

it("keys generations by model and channel voice and asks for email paragraphs", async () => {
  const output = { reply: null, action: null, followThrough: [] };
  jest.mocked(generateText).mockResolvedValue({ output } as Awaited<ReturnType<typeof generateText>>);
  const cache = jest.fn(direct);
  await interpretThread(context, "", settings, cache);
  const mailProfile = { ...profile, id: "10000000-0000-4000-8000-000000000022", model: "gpt-6.1-terra" };
  await interpretThread(context, "", { channel: "mail", selection: { ...selection, profile: mailProfile } }, cache);
  const [messageRequest, mailRequest] = jest.mocked(generateText).mock.calls.map(([request]) => request);
  expect(messageRequest.system).toContain("short, conversational text reply");
  expect(mailRequest.system).toContain("email body with short paragraphs");
  expect(createAdminAiModel).toHaveBeenLastCalledWith(mailProfile, "openai", mailRequest.system);
  expect(cache.mock.calls[0][0]).not.toBe(cache.mock.calls[1][0]);
});


it("uses stateless streaming for a ChatGPT connection", async () => {
  const output = { reply: "Which subject?", action: null, followThrough: [] };
  jest.mocked(streamText).mockReturnValue({ output: Promise.resolve(output) } as unknown as ReturnType<typeof streamText>);
  const result = await interpretThread(context, "", { ...settings, selection: { profile, kind: "codex" } }, direct);
  expect(result).toEqual(output);
  expect(createAdminAiModel).toHaveBeenCalledWith(profile, "codex", expect.stringContaining("conversational"));
  expect(streamText).toHaveBeenCalledWith(expect.objectContaining({
    model: sdkModel, system: undefined, maxOutputTokens: undefined,
    providerOptions: { openai: { store: false, reasoningEffort: "none" } },
  }));
  expect(generateText).not.toHaveBeenCalled();
});

it("supplies the output schema in the OpenRouter prompt when the adapter uses JSON mode", async () => {
  const output = { reply: "Which subject?", action: null, followThrough: [] };
  jest.mocked(generateText).mockResolvedValue({ output } as Awaited<ReturnType<typeof generateText>>);
  const result = await interpretThread(context, "", { ...settings, selection: { profile, kind: "openrouter" } }, direct);
  expect(result).toEqual(output);
  expect(generateText).toHaveBeenCalledWith(expect.objectContaining({
    temperature: profile.temperature,
    providerOptions: { openrouter: { provider: { data_collection: "deny", zdr: true, require_parameters: true } } },
    system: expect.stringContaining('"followThrough"'),
  }));
});
