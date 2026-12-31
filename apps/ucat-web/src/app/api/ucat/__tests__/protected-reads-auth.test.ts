/** @jest-environment node */

import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { GET as activeAttempt } from "../exam-attempts/active/route";
import { GET as lessonDetail } from "../learning-modules/[id]/route";
import { POST as startLesson } from "../learning-modules/[id]/start/route";
import { GET as studentProfile } from "../profile/route";
import { GET as quotaUsage } from "../quota-usage/route";
import { fetchLessonPracticeRecommendation } from "@/features/learning/server/lesson-practice-recommendation";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { getSupabaseServerClient } from "@/lib/supabase/server";

jest.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({
  supabaseAdmin: { from: jest.fn(), rpc: jest.fn() },
}));
jest.mock("@/lib/sentry/capture-api-error", () => ({
  captureApiError: jest.fn(),
}));
jest.mock("@/features/learning/server/lesson-practice-recommendation", () => ({
  fetchLessonPracticeRecommendation: jest.fn(),
}));

const getUser = jest.fn();
const from = jest.fn();
const lessonId = "fixture-lesson";

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getSupabaseServerClient).mockResolvedValue({
    auth: { getUser },
    from,
  } as never);
});

it("retains the existing Auth-error contract for the lesson start mutation", async () => {
  getUser.mockResolvedValue({
    data: { user: null },
    error: new AuthSessionMissingError(),
  });

  const response = await startLesson(
    new NextRequest(
      `http://localhost/api/ucat/learning-modules/${lessonId}/start`,
      {
        method: "POST",
      },
    ),
    { params: Promise.resolve({ id: lessonId }) },
  );

  expect(supabaseAdmin?.from).not.toHaveBeenCalled();
  expect(supabaseAdmin?.rpc).not.toHaveBeenCalled();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "Failed to get user" });
});

describe.each([
  ["active attempt", activeAttempt],
  [
    "lesson detail",
    () =>
      lessonDetail(
        new NextRequest(
          `http://localhost/api/ucat/learning-modules/${lessonId}`,
        ),
        { params: Promise.resolve({ id: lessonId }) },
      ),
  ],
  ["student profile", studentProfile],
  ["quota usage", quotaUsage],
])("GET %s", (_route, get) => {
  it.each([
    ["missing session", new AuthSessionMissingError()],
    [
      "expired session",
      new AuthApiError("Session expired", 401, "session_expired"),
    ],
    ["no authenticated user", null],
  ])(
    "returns 401 before any protected read for %s",
    async (_scenario, error) => {
      getUser.mockResolvedValue({ data: { user: null }, error });

      const response = await get();

      expect(from).not.toHaveBeenCalled();
      expect(supabaseAdmin?.from).not.toHaveBeenCalled();
      expect(supabaseAdmin?.rpc).not.toHaveBeenCalled();
      expect(fetchLessonPracticeRecommendation).not.toHaveBeenCalled();
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "Unauthorized" });
    },
  );

  it("preserves the Auth dependency failure response before any protected read", async () => {
    getUser.mockResolvedValue({
      data: { user: null },
      error: new AuthRetryableFetchError("Synthetic Auth failure", 503),
    });

    const response = await get();

    expect(from).not.toHaveBeenCalled();
    expect(supabaseAdmin?.from).not.toHaveBeenCalled();
    expect(supabaseAdmin?.rpc).not.toHaveBeenCalled();
    expect(fetchLessonPracticeRecommendation).not.toHaveBeenCalled();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Failed to get user" });
  });
});
