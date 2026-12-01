/**
 * @jest-environment node
 */
import { POST } from "../route";
import { getAdminAiClient } from "@/features/admin-ai/server/settings";
import { loadQuickReplyContext } from "@/features/quick-replies/server/context";
import { interpretThread } from "@/features/quick-replies/server/interpret";

jest.mock("@/features/admin-ai/server/settings", () => ({ getAdminAiClient: jest.fn() }));
jest.mock("@/features/quick-replies/server/context", () => ({ loadQuickReplyContext: jest.fn() }));
jest.mock("@/features/quick-replies/server/interpret", () => ({ interpretThread: jest.fn() }));
jest.mock("@/features/quick-replies/server/generations", () => ({ generateOnce: jest.fn() }));
jest.mock("@/features/quick-replies/server/follow-through", () => ({ reconcileFollowThrough: jest.fn().mockResolvedValue(null) }));

const target = { kind: "email", id: "fictional-thread" };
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
  jest.mocked(loadQuickReplyContext).mockResolvedValue(context);
  jest.mocked(interpretThread).mockResolvedValue({
    action: { kind: "enquiry", studentId: null, sessionId: null },
    reply: "We’d be happy to organise a trial.",
    followThrough: null,
  });
});

it("returns neither thread data nor a model call to a caller without AdminStaff access", async () => {
  jest.mocked(getAdminAiClient).mockResolvedValue(null);
  const response = await POST(request({ target, includeReply: true }));
  expect(response.status).toBe(403);
  expect(loadQuickReplyContext).not.toHaveBeenCalled();
  expect(interpretThread).not.toHaveBeenCalled();
});

it("uses the verified message as the source for an action and keeps the response private", async () => {
  const response = await POST(request({ target, includeReply: true }));
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  await expect(response.json()).resolves.toMatchObject({
    action: { kind: "enquiry", source: { kind: "email", id: "incoming" } },
    reply: "We’d be happy to organise a trial.",
  });
});

it("uses a typed draft for the action without generating a replacement draft or follow-through card", async () => {
  const response = await POST(request({ target, includeReply: true, draft: "I'll book the trial." }));
  expect(interpretThread).toHaveBeenCalledWith(context, "I'll book the trial.", expect.any(Function));
  await expect(response.json()).resolves.toMatchObject({ reply: null, followThrough: null });
});


it("keeps an action on a read inbound thread while leaving the composer preview empty", async () => {
  const response = await POST(request({ target, includeReply: false }));
  await expect(response.json()).resolves.toMatchObject({
    action: { kind: "enquiry", source: { kind: "email", id: "incoming" } },
    reply: null,
  });
});
