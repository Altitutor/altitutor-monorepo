/** @jest-environment node */

import * as Sentry from "@sentry/nextjs";
import { after, NextRequest } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { discardExamAttempt } from "@/lib/ucat/exam-attempt/service";
import { POST } from "../route";

jest.mock("next/server", () => ({
  ...jest.requireActual("next/server"),
  after: jest.fn(),
}));
jest.mock("@sentry/nextjs", () => ({
  ...jest.requireActual("@sentry/nextjs"),
  captureMessage: jest.fn(),
  flush: jest.fn(),
  getClient: jest.fn(),
}));
jest.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: { from: jest.fn() },
}));
jest.mock("@/lib/ucat/exam-attempt/service", () => ({
  discardExamAttempt: jest.fn(),
}));
jest.mock("@/lib/sentry/capture-api-error", () => ({
  captureApiError: jest.fn(),
}));

const mockServerClient = jest.mocked(getSupabaseServerClient);
const mockDiscardExamAttempt = jest.mocked(discardExamAttempt);
const mockFrom = jest.mocked(supabaseAdmin!.from);
const discardPath = "/api/ucat/exam-attempts/discard";
const attemptId = "54800000-0000-4000-8000-000000000001";
const setId = "54800000-0000-4000-8000-000000000002";

function discardRequest(kind = "practice", referer = `/sets/sections/2/${setId}`) {
  return new NextRequest(`https://ucat.example${discardPath}`, {
    method: "POST",
    headers: { referer: `https://ucat.example${referer}?token=private-url` },
    body: JSON.stringify({ kind, attemptId }),
  });
}

type ObservedRow = {
  completed_at?: string;
  discarded_at?: string;
  expired_at?: string;
  student_ucat_mock_attempt_id?: string;
};

function observeRow(data: ObservedRow | null, error: Error | null = null) {
  const eq = jest.fn().mockReturnThis();
  const select = jest.fn().mockReturnValue({
    eq,
    abortSignal: jest.fn().mockReturnThis(),
    maybeSingle: async () => ({ data, error }),
  });
  mockFrom.mockReturnValue({ select } as never);
  return eq;
}

describe("POST /api/ucat/exam-attempts/discard", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockServerClient.mockResolvedValue({
      auth: {
        getUser: jest.fn(async () => ({
          data: { user: { id: "user-1" } },
          error: null,
        })),
      },
    } as never);
    jest.mocked(Sentry.getClient).mockReturnValue({
      getOptions: () => ({ enabled: true }),
    } as ReturnType<typeof Sentry.getClient>);
    mockFrom.mockReturnValue({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: { id: "private-student" },
            error: null,
          }),
        }),
      }),
    } as never);
  });

  it("returns a client error for malformed JSON", async () => {
    const response = await POST({
      json: async () => {
        throw new SyntaxError("Malformed JSON");
      },
    } as unknown as NextRequest);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "Invalid request body",
    });
    expect(mockDiscardExamAttempt).not.toHaveBeenCalled();
  });

  it("returns the original no-op response and observes the matching owned row after it", async () => {
    mockDiscardExamAttempt.mockResolvedValue(false);
    const response = await POST(discardRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true, discarded: false });
    expect(mockFrom).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
    const eq = observeRow({ completed_at: "private-time" });
    await (jest.mocked(after).mock.calls[0][0] as () => Promise<void>)();
    expect(mockFrom).toHaveBeenLastCalledWith("student_practice_sessions");
    expect(eq.mock.calls).toEqual([
      ["id", attemptId],
      ["student_id", "private-student"],
    ]);
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      "UCAT section-set discard unconfirmed (practice, completed)",
      expect.objectContaining({
        tags: expect.objectContaining({
          attempt_kind: "practice",
          observed_state: "completed",
        }),
      }),
    );
    expect(JSON.stringify(jest.mocked(Sentry.captureMessage).mock.calls)).not.toMatch(
      /private|54800000/,
    );
  });

  it.each([
    ["set", { student_ucat_mock_attempt_id: "private-parent" }, "mock_child"],
    ["mock", { expired_at: "private-time" }, "expired"],
    ["practice", { discarded_at: "private-time" }, "discarded"],
    ["practice", {}, "still_eligible"],
    ["practice", null, "unavailable"],
  ] as const)("observes %s with result %s as %s", async (kind, row, state) => {
    mockDiscardExamAttempt.mockResolvedValue(false);
    const response = await POST(discardRequest(kind));
    await expect(response.json()).resolves.toEqual({ success: true, discarded: false });
    observeRow(row);
    await (jest.mocked(after).mock.calls[0][0] as () => Promise<void>)();
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      `UCAT section-set discard unconfirmed (${kind}, ${state})`,
      expect.objectContaining({
        tags: { attempt_kind: kind, observed_state: state },
      }),
    );
  });

  it("preserves a no-op response if observing or delivering it fails", async () => {
    mockDiscardExamAttempt.mockResolvedValue(false);
    jest.mocked(Sentry.flush).mockRejectedValue(new Error("private-sink-error"));
    const response = await POST(discardRequest());
    observeRow(null, new Error("private-lookup-error"));

    await expect((jest.mocked(after).mock.calls[0][0] as () => Promise<void>)()).resolves.toBeUndefined();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true, discarded: false });
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      "UCAT section-set discard unconfirmed (practice, lookup_failed)",
      expect.objectContaining({
        tags: { attempt_kind: "practice", observed_state: "lookup_failed" },
      }),
    );
  });

  it.each([
    [true, `/sets/sections/2/${setId}`],
    [false, "/practice"],
  ] as const)("skips the observation for result %s from %s", async (discarded, referer) => {
    mockDiscardExamAttempt.mockResolvedValue(discarded);
    const response = await POST(discardRequest("practice", referer));

    await expect(response.json()).resolves.toEqual({
      success: true,
      discarded,
      ...(discarded ? { practiceAccountId: "user-1" } : {}),
    });
    expect(after).not.toHaveBeenCalled();
    expect(mockFrom).toHaveBeenCalledTimes(1);
  });
});
