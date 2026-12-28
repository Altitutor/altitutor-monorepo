/** @jest-environment node */

import { NextRequest } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { GET, PATCH } from "../route";

jest.mock("@/lib/sentry/capture-api-error", () => ({ captureApiError: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: { from: jest.fn() } }));
jest.mock("@/lib/ucat/practice-day-discount", () => ({ maybeGrantPracticeDayDiscount: jest.fn() }));
jest.mock("@/lib/analytics/posthog-server", () => ({ captureUcatLearningActivityCompletedInBackground: jest.fn() }));
jest.mock("@/features/preparation/server/preparation-refresh-worker", () => ({ processPendingPreparationRefreshes: jest.fn() }));

const params = { params: Promise.resolve({ id: "practice-session" }) };

function setup(row: { discarded_at: string | null; expired_at: string | null } | null) {
  jest.mocked(getSupabaseServerClient).mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "account" } }, error: null }) },
  } as unknown as Awaited<ReturnType<typeof getSupabaseServerClient>>);

  const sessionRead = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: async () => ({ data: row, error: null }),
  };
  const from = (supabaseAdmin as unknown as { from: jest.Mock }).from;
  from.mockImplementation((table: string) => table === "students" ? {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: async () => ({ data: { id: "student" }, error: null }),
  } : sessionRead);
  return sessionRead;
}

it.each(["discarded_at", "expired_at"])("reports when a scoped session has %s set", async (column) => {
  const sessionRead = setup({ discarded_at: null, expired_at: null, [column]: "2026-12-28T08:00:00Z" });
  const response = await GET(new NextRequest("http://localhost/api/ucat/practice-sessions/practice-session"), params);

  expect(sessionRead.eq).toHaveBeenCalledWith("student_id", "student");
  expect(response.status).toBe(410);
  expect(await response.json()).toMatchObject({ code: "PRACTICE_SESSION_ENDED" });
});

it("reports a definitively missing scoped session as a typed 404", async () => {
  const sessionRead = setup(null);
  const response = await GET(new NextRequest("http://localhost/api/ucat/practice-sessions/practice-session"), params);

  expect(sessionRead.eq).toHaveBeenCalledWith("student_id", "student");
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ code: "PRACTICE_SESSION_NOT_FOUND" });
});

it.each([["GET", GET], ["PATCH", PATCH]] as const)(
  "rejects an initiating account that differs from the authenticated cookie on %s",
  async (method, handler) => {
    setup(null);
    jest.mocked(supabaseAdmin!.from).mockClear();
    const request = new NextRequest("http://localhost/api/ucat/practice-sessions/practice-session", {
      method,
      headers: {
        "Content-Type": "application/json",
        "x-ucat-practice-account": "previous-account",
      },
      ...(method === "PATCH" ? { body: JSON.stringify({ complete: false }) } : {}),
    });

    const response = await handler(request, params);
    expect(response.status).toBe(409);
    expect(supabaseAdmin!.from).not.toHaveBeenCalled();
  },
);
