/**
 * @jest-environment node
 */
import { generateText } from "ai";
import { interpretThread } from "../interpret";

jest.mock("server-only", () => ({}));
jest.mock("ai", () => ({ generateText: jest.fn(), Output: { object: (input: object) => input } }));
jest.mock("@ai-sdk/openai", () => ({ createOpenAI: () => ({ responses: () => "fixture-model" }) }));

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
const direct: Parameters<typeof interpretThread>[2] = (_input, request) => request();

let previous: string | undefined;
beforeEach(() => { previous = process.env.ADMIN_QUICK_REPLIES_OPENAI_API_KEY; });
afterEach(() => {
  if (previous === undefined) delete process.env.ADMIN_QUICK_REPLIES_OPENAI_API_KEY;
  else process.env.ADMIN_QUICK_REPLIES_OPENAI_API_KEY = previous;
  jest.clearAllMocks();
});

it("resolves tomorrow as an Adelaide calendar date across daylight-saving rollover", async () => {
  delete process.env.ADMIN_QUICK_REPLIES_OPENAI_API_KEY;
  const result = await interpretThread(context, "", direct);
  expect(result.action).toMatchObject({ studentId: student.id, sessionId: "monday" });
  expect(generateText).not.toHaveBeenCalled();
});

it("uses one bounded structured call and leaves recipient addresses out of the model input", async () => {
  process.env.ADMIN_QUICK_REPLIES_OPENAI_API_KEY = "fixture-value";
  const output = { reply: null, action: null, followThrough: null };
  jest.mocked(generateText).mockResolvedValue({ output } as Awaited<ReturnType<typeof generateText>>);
  const result = await interpretThread({
    ...context,
    replyAddress: "family@example.test",
    messages: [{ ...context.messages[0], recipients: ["family@example.test"] }],
  }, "", direct);
  expect(result).toEqual(output);
  expect(generateText).toHaveBeenCalledTimes(1);
  const request = jest.mocked(generateText).mock.calls[0][0];
  expect(request).toMatchObject({
    maxRetries: 0, maxOutputTokens: 500,
    providerOptions: { openai: { store: false, reasoningEffort: "none" } },
  });
  expect(request.tools).toBeUndefined();
  expect(request.prompt).not.toContain("family@example.test");
});


it("leaves an unqualified model-selected sibling unresolved", async () => {
  process.env.ADMIN_QUICK_REPLIES_OPENAI_API_KEY = "fixture-value";
  const output = {
    reply: null, action: { kind: "absence", studentId: student.id, sessionId: "monday" }, followThrough: null,
  };
  jest.mocked(generateText).mockResolvedValue({ output } as Awaited<ReturnType<typeof generateText>>);
  const result = await interpretThread({
    ...context, students: [student, { id: "sibling", name: "Bob Reader" }],
  }, "", direct);
  expect(result.action).toMatchObject({ kind: "absence", studentId: null, sessionId: null });
});
