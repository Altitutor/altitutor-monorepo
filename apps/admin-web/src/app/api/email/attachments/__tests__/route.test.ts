/** @jest-environment node */
import { NextRequest } from "next/server";
import { POST } from "../route";

const mockClaim = jest.fn(async () => ({
  data: { state: "ready" },
  error: null,
}));
const mockLock = jest.fn(async () => ({
  data: { message_id: "draft" },
  error: null,
}));
const mockUpdateChain = {
  eq: jest.fn().mockReturnThis(),
  select: jest.fn().mockReturnThis(),
  maybeSingle: mockLock,
};
const mockUpdate = jest.fn(() => mockUpdateChain);
const mockFrom = jest.fn(() => ({ update: mockUpdate }));
const mockMailbox = {
  message: jest.fn(async () => ({
    id: "draft",
    draft: true,
    changeKey: "one",
  })),
  attachments: jest.fn(async () => [] as { size: number }[]),
  addAttachment: jest.fn(async () => ({ id: "attachment" })),
};
const mockConnectMailbox = jest.fn(async () => mockMailbox);
const mockObserve = jest.fn(async (_admin: unknown, _message: unknown) => ({
  id: "draft",
  changeKey: "two",
}));
let mockAccessError: { error: string; status: number } | undefined;

jest.mock("@/features/email/server/auth", () => ({
  emailAccess: async () =>
    mockAccessError ?? {
      staff: { id: "synthetic-staff" },
      admin: { rpc: mockClaim, from: mockFrom },
    },
}));
jest.mock("@/features/email/server/connection", () => ({
  connectMailbox: () => mockConnectMailbox(),
}));
jest.mock("@/features/email/server/observe", () => ({
  observeMailboxMessage: (admin: unknown, message: unknown) =>
    mockObserve(admin, message),
}));

function request(body?: BodyInit, contentType?: string) {
  return new NextRequest("http://localhost/api/email/attachments", {
    method: "POST",
    headers: contentType ? { "Content-Type": contentType } : undefined,
    body,
  });
}
function upload() {
  const form = new FormData();
  form.set("id", "draft");
  form.set("changeKey", "one");
  form.set("editToken", "editor");
  form.set(
    "file",
    new File(["fixture"], "fixture.txt", { type: "text/plain" }),
  );
  return form;
}
function expectNoWrite() {
  expect(mockClaim).not.toHaveBeenCalled();
  expect(mockFrom).not.toHaveBeenCalled();
  expect(mockConnectMailbox).not.toHaveBeenCalled();
}
beforeEach(() => {
  jest.clearAllMocks();
  mockAccessError = undefined;
  mockClaim.mockResolvedValue({ data: { state: "ready" }, error: null });
  mockLock.mockResolvedValue({ data: { message_id: "draft" }, error: null });
  mockMailbox.message.mockResolvedValue({
    id: "draft",
    draft: true,
    changeKey: "one",
  });
  mockMailbox.attachments.mockResolvedValue([]);
  mockMailbox.addAttachment.mockResolvedValue({ id: "attachment" });
});

it.each([
  [
    "malformed multipart body",
    "invalid",
    "multipart/form-data; boundary=fixture",
  ],
  ["missing boundary", "invalid", "multipart/form-data"],
  ["JSON input", "{}", "application/json"],
  ["missing body and content type", undefined, undefined],
])(
  "returns a controlled 400 for %s using the real body parser",
  async (_name, body, contentType) => {
    const response = await POST(request(body, contentType));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "Invalid attachment upload. Choose the file and try again.",
    });
    expectNoWrite();
  },
);

it.each([401, 403, 503])(
  "preserves the access gate's %i before parsing input",
  async (status) => {
    mockAccessError = { error: "Access unavailable", status };
    const input = request("invalid", "multipart/form-data; boundary=fixture");
    const parser = jest.spyOn(input, "formData");
    const response = await POST(input);
    expect(response.status).toBe(status);
    expect(parser).not.toHaveBeenCalled();
    expectNoWrite();
  },
);

it.each(["id", "changeKey", "editToken", "file"])(
  "rejects parsed multipart input missing %s before claiming the draft",
  async (field) => {
    const form = upload();
    form.delete(field);
    expect((await POST(request(form))).status).toBe(400);
    expectNoWrite();
  },
);

it("preserves the small-upload size limit", async () => {
  const form = upload();
  form.set("file", new File([new Uint8Array(3_000_000)], "too-large.bin"));
  expect((await POST(request(form))).status).toBe(400);
  expectNoWrite();
});

it("uploads a valid parsed file with the same draft claim, observation and unlock", async () => {
  const response = await POST(request(upload()));
  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({
    state: "saved",
    message: { id: "draft", changeKey: "two" },
    attachment: { id: "attachment" },
  });
  expect(mockClaim).toHaveBeenCalledWith("email_claim_draft", {
    p_message_id: "draft",
    p_change_key: "one",
    p_staff_id: "synthetic-staff",
    p_token: "editor",
  });
  expect(mockMailbox.addAttachment).toHaveBeenCalledTimes(1);
  expect(mockMailbox.addAttachment).toHaveBeenCalledWith("draft", {
    name: "fixture.txt",
    contentType: "text/plain",
    contentBytes: Buffer.from("fixture").toString("base64"),
  });
  expect(mockObserve).toHaveBeenCalledTimes(1);
  expect(mockUpdate).toHaveBeenLastCalledWith({ writing_until: null });
});

it("preserves rejection of a shared draft claimed by another editor", async () => {
  mockClaim.mockResolvedValue({ data: { state: "conflict" }, error: null });
  expect((await POST(request(upload()))).status).toBe(409);
  expect(mockConnectMailbox).not.toHaveBeenCalled();
});

it.each([
  { id: "draft", draft: false, changeKey: "one" },
  { id: "draft", draft: true, changeKey: "changed" },
])("preserves rejection of a changed provider draft: %j", async (draft) => {
  mockMailbox.message.mockResolvedValue(draft);
  expect((await POST(request(upload()))).status).toBe(409);
  expect(mockMailbox.addAttachment).not.toHaveBeenCalled();
  expect(mockUpdate).toHaveBeenLastCalledWith({ writing_until: null });
});

it("preserves aggregate attachment size validation", async () => {
  mockMailbox.attachments.mockResolvedValue([{ size: 20_000_000 }]);
  expect((await POST(request(upload()))).status).toBe(400);
  expect(mockMailbox.addAttachment).not.toHaveBeenCalled();
});

it("keeps provider failures distinct from malformed input and releases the write hold", async () => {
  mockMailbox.addAttachment.mockRejectedValueOnce(
    new Error("provider unavailable"),
  );
  const response = await POST(request(upload()));
  expect(response.status).toBe(503);
  await expect(response.json()).resolves.toMatchObject({
    error: expect.stringContaining("outcome could not be confirmed"),
  });
  expect(mockUpdate).toHaveBeenLastCalledWith({ writing_until: null });
});
