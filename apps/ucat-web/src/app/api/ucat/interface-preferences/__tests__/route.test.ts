/** @jest-environment node */

import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { GET } from "../route";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { UCAT_PREFERENCES_ACCOUNT_HEADER } from "@/features/interface-preferences/api/interface-preferences-api";

jest.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ supabaseAdmin: null }));
jest.mock("@/lib/sentry/capture-api-error", () => ({
  captureApiError: jest.fn(),
}));

const getUser = jest.fn();
const maybeSingle = jest.fn();
const eq = jest.fn(() => ({ maybeSingle }));
const select = jest.fn(() => ({ eq }));
const from = jest.fn(() => ({ select }));
const fixtureAccount = "fixture-student";

function request(account = fixtureAccount) {
  return new NextRequest("http://localhost/api/ucat/interface-preferences", {
    headers: { [UCAT_PREFERENCES_ACCOUNT_HEADER]: account },
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getSupabaseServerClient).mockResolvedValue({
    auth: { getUser },
    from,
  } as never);
});

it.each([
  ["missing session", new AuthSessionMissingError()],
  [
    "expired session",
    new AuthApiError("Session expired", 401, "session_expired"),
  ],
  ["no authenticated user", null],
])(
  "returns 401 without reading preferences for %s",
  async (_scenario, error) => {
    getUser.mockResolvedValue({ data: { user: null }, error });

    const response = await GET(request());

    expect(from).not.toHaveBeenCalled();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  },
);

it.each([
  new AuthRetryableFetchError("Synthetic Auth failure", 503),
  new AuthApiError("Synthetic Auth failure", 503, "session_expired"),
])(
  "keeps an unavailable Auth service distinct and permits a later read",
  async (error) => {
    getUser
      .mockResolvedValueOnce({ data: { user: null }, error })
      .mockResolvedValueOnce({
        data: { user: { id: fixtureAccount } },
        error: null,
      });
    maybeSingle.mockResolvedValue({ data: null, error: null });

    const response = await GET(request());

    expect(from).not.toHaveBeenCalled();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Failed to get user" });
    expect((await GET(request())).status).toBe(200);
    expect(from).toHaveBeenCalledTimes(1);
  },
);

it("reads the student view for the matching verified account", async () => {
  getUser.mockResolvedValue({
    data: { user: { id: fixtureAccount } },
    error: null,
  });
  maybeSingle.mockResolvedValue({
    data: { preferences: { theme: "dark" } },
    error: null,
  });

  const response = await GET(request());

  expect(from).toHaveBeenCalledWith("vstudent_ucat_interface_preferences");
  expect(eq).toHaveBeenCalledWith("app_key", "ucat-web");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    preferences: { theme: "dark" },
  });
});

it("rejects a stale account header without reading preferences", async () => {
  getUser.mockResolvedValue({
    data: { user: { id: fixtureAccount } },
    error: null,
  });

  const response = await GET(request("other-fixture-account"));

  expect(from).not.toHaveBeenCalled();
  expect(response.status).toBe(409);
});
