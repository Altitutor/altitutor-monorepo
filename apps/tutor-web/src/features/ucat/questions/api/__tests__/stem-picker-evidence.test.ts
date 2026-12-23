import * as Sentry from "@sentry/nextjs";
import { ucatQuestionsApi } from "../questions";

const mockRpc = jest.fn();
jest.mock("@/shared/lib/supabase/client", () => ({ getSupabaseClient: () => ({ rpc: mockRpc }) }));
jest.mock("@sentry/nextjs", () => ({ captureEvent: jest.fn() }));

const timeout = { code: "57014", message: "private provider details" };
const capture = jest.mocked(Sentry.captureEvent);

beforeEach(() => {
  mockRpc.mockReset();
  capture.mockReset();
});

it("reports a first-page statement timeout and throws the original error", async () => {
  mockRpc.mockResolvedValueOnce({ status: 500, error: timeout });
  await expect(ucatQuestionsApi.getStemCatalog({ publishedOnly: true })).rejects.toBe(timeout);
  expect(capture).toHaveBeenCalledTimes(1);
  expect(capture).toHaveBeenCalledWith(expect.objectContaining({
    fingerprint: ["tutor-ucat-stem-picker-statement-timeout"],
    tags: { app: "tutor-web", "ucat.stem_picker.stage": "first", "ucat.stem_picker.published_only": true, "ucat.stem_picker.outcome": "57014" },
    extra: { elapsed_ms: expect.any(Number), requested_size: 500 },
  }));
  expect(JSON.stringify(capture.mock.calls)).not.toContain(timeout.message);
});

it("reports a continuation timeout without capturing the cursor or returned content", async () => {
  mockRpc.mockResolvedValueOnce({ status: 200, data: { items: [{ stem_text: "private stem" }], nextCursor: "private cursor" } });
  mockRpc.mockResolvedValueOnce({ status: 500, error: timeout });
  await expect(ucatQuestionsApi.getStemCatalog()).rejects.toBe(timeout);
  expect(mockRpc).toHaveBeenNthCalledWith(2, "tutor_ucat_list_stem_picker_catalog", {
    p_limit: 500, p_published_only: false, p_after_id: "private cursor",
  });
  expect(capture).toHaveBeenCalledTimes(1);
  expect(capture.mock.calls[0]?.[0].tags).toMatchObject({
    "ucat.stem_picker.stage": "continuation", "ucat.stem_picker.published_only": false,
  });
  expect(JSON.stringify(capture.mock.calls)).not.toContain("private");
});

it("leaves successful pages and unrelated failures silent", async () => {
  const row = { id: "synthetic stem" };
  mockRpc.mockResolvedValueOnce({ status: 200, data: { items: [row], nextCursor: null } });
  await expect(ucatQuestionsApi.getStemCatalog()).resolves.toEqual([row]);
  const denied = { code: "42501" };
  mockRpc.mockResolvedValueOnce({ status: 403, error: denied });
  await expect(ucatQuestionsApi.getStemCatalog()).rejects.toBe(denied);
  expect(capture).not.toHaveBeenCalled();
});

it("preserves the timeout when the telemetry sink throws", async () => {
  capture.mockImplementationOnce(() => { throw new Error("sink unavailable"); });
  mockRpc.mockResolvedValueOnce({ status: 500, error: timeout });
  await expect(ucatQuestionsApi.getStemCatalog()).rejects.toBe(timeout);
  expect(capture).toHaveBeenCalledTimes(1);
});
