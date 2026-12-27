/** @jest-environment node */

import * as Sentry from "@sentry/nextjs";
import { createServerClient } from "@supabase/ssr";
import { NextRequest } from "next/server";
import { getAuthCookieName } from "../lib/supabase/auth-cookie";
import { middleware } from "../middleware";

jest.mock("@supabase/ssr", () => ({ createServerClient: jest.fn() }));
jest.mock("@sentry/nextjs", () => ({
  captureMessage: jest.fn(),
  instrumentSupabaseClient: jest.fn(),
}));

const mockCreateServerClient = jest.mocked(createServerClient);
const mockCaptureMessage = jest.mocked(Sentry.captureMessage);
const mockGetClaims = jest.fn();
const mockFrom = jest.fn();
const mockRpc = jest.fn();

const request = (
  path: string,
  init?: ConstructorParameters<typeof NextRequest>[1],
) => new NextRequest(`https://ucat.altitutor.test${path}`, init);

describe("UCAT session middleware", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetClaims.mockReset();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://supabase.altitutor.test";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key";
    mockGetClaims.mockResolvedValue({
      data: { claims: { sub: "student-1" } },
      error: null,
    });
    mockCreateServerClient.mockReturnValue({
      auth: { getClaims: mockGetClaims },
      from: mockFrom,
      rpc: mockRpc,
    } as never);
  });

  it.each([undefined, "isolated-project-app-auth"])(
    "uses the configured cookie namespace (%s) for session verification",
    async (override) => {
      const previous = process.env.NEXT_PUBLIC_AUTH_COOKIE_NAME;
      try {
        if (override === undefined) delete process.env.NEXT_PUBLIC_AUTH_COOKIE_NAME;
        else process.env.NEXT_PUBLIC_AUTH_COOKIE_NAME = override;
        await middleware(request("/dashboard"));
        expect(mockCreateServerClient).toHaveBeenCalledWith(
          expect.any(String),
          expect.any(String),
          expect.objectContaining({ cookieOptions: expect.objectContaining({ name: override || "student-auth" }) }),
        );
      } finally {
        if (previous === undefined) delete process.env.NEXT_PUBLIC_AUTH_COOKIE_NAME;
        else process.env.NEXT_PUBLIC_AUTH_COOKIE_NAME = previous;
      }
    },
  );

  it("allows browser ticket redemption before a cookie session exists", async () => {
    const response = await middleware(request("/mobile-browser"));
    expect(response.status).toBe(200);
    expect(mockGetClaims).not.toHaveBeenCalled();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("keeps native ticket handoff behind login and preserves its challenge", async () => {
    mockGetClaims.mockResolvedValue({
      data: null,
      error: { name: "AuthSessionMissingError" },
    });
    const response = await middleware(
      request("/mobile-auth?challenge=proof&state=nonce"),
    );
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("redirect")).toBe(
      "/mobile-auth?challenge=proof&state=nonce",
    );
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("records the native ingress decision with only allowlisted fields", async () => {
    const previousCookieName = process.env.NEXT_PUBLIC_AUTH_COOKIE_NAME;
    process.env.NEXT_PUBLIC_AUTH_COOKIE_NAME = "synthetic-namespace";
    const log = jest.spyOn(console, "info").mockImplementation(() => {});
    try {
      mockGetClaims
        .mockResolvedValueOnce({
          data: null,
          error: { name: "AuthSessionMissingError" },
        })
        .mockResolvedValueOnce({
          data: null,
          error: { name: "AuthUnknownError", code: "upstream" },
        });
      const anonymous = await middleware(
        request("/mobile-auth", {
          headers: {
            host: "ucat.altitutor.test",
            cookie: "other-auth=synthetic-value",
          },
        }),
      );
      const unavailable = await middleware(
        request("/mobile-auth", {
          headers: { host: "synthetic-other-host.test" },
        }),
      );
      const forwarded = await middleware(
        request("/mobile-auth?state=synthetic-state", {
          headers: {
            host: "ucat.altitutor.test",
            cookie: "synthetic-namespace.0=synthetic-cookie",
            "x-synthetic-header": "synthetic-header-value",
          },
        }),
      );
      await middleware(request("/dashboard"));
      await middleware(request("/mobile-auth", { method: "HEAD" }));

      expect(anonymous.status).toBe(307);
      expect(unavailable.status).toBe(503);
      expect(forwarded.headers.get("x-middleware-next")).toBe("1");
      expect(JSON.parse(JSON.stringify(log.mock.calls))).toEqual([
        ["[DEBUG-ucat-native-ingress-v1]", {
          auth_cookie_present: false,
          request_host_matches_route: true,
          outcome: "login",
        }],
        ["[DEBUG-ucat-native-ingress-v1]", {
          auth_cookie_present: false,
          request_host_matches_route: false,
          outcome: "unavailable",
        }],
        ["[DEBUG-ucat-native-ingress-v1]", {
          auth_cookie_present: true,
          request_host_matches_route: true,
          outcome: "forward",
        }],
      ]);
    } finally {
      log.mockRestore();
      if (previousCookieName === undefined) delete process.env.NEXT_PUBLIC_AUTH_COOKIE_NAME;
      else process.env.NEXT_PUBLIC_AUTH_COOKIE_NAME = previousCookieName;
    }
  });

  it("preserves the native login redirect when the diagnostic sink fails", async () => {
    mockGetClaims.mockResolvedValue({
      data: null,
      error: { name: "AuthSessionMissingError" },
    });
    const log = jest.spyOn(console, "info").mockImplementation(() => {
      throw new Error("Synthetic diagnostic sink failure");
    });
    try {
      const response = await middleware(request("/mobile-auth"));
      expect(log).toHaveBeenCalledTimes(1);
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(
        "https://ucat.altitutor.test/login?redirect=%2Fmobile-auth",
      );
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    } finally {
      log.mockRestore();
    }
  });

  it("does not bypass auth for similarly named mobile pages", async () => {
    mockGetClaims.mockResolvedValue({
      data: null,
      error: { name: "AuthSessionMissingError" },
    });
    const response = await middleware(request("/mobile-browser-preview"));
    expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
  });

  it("does no database work for protected navigation", async () => {
    const response = await middleware(request("/dashboard"));
    expect(response.status).toBe(200);
    expect(
      response.headers.get("x-middleware-request-x-altitutor-verified-user-id"),
    ).toBe("student-1");
    expect(mockFrom).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it.each([
    "/sessions/50000000-0000-0000-0000-000000000005",
    "/sessions/50000000-0000-0000-0000-000000000005/live",
  ])("preserves the live signup return for %s without trusting a supplied header", async (livePath) => {
    const headers = { "x-ucat-signup-return": "/forged" };
    const live = await middleware(request(livePath, { headers }));
    expect(live.headers.get("x-middleware-request-x-ucat-signup-return")).toBe(livePath);
    expect(live.headers.get("x-middleware-request-x-altitutor-verified-user-id")).toBe("student-1");
    const other = await middleware(request("/dashboard", { headers }));
    expect(other.headers.get("x-middleware-request-x-ucat-signup-return")).toBeNull();
  });

  it("strips an unverified identity header from anonymous requests", async () => {
    mockGetClaims.mockResolvedValue({
      data: null,
      error: { name: "AuthSessionMissingError" },
    });
    const response = await middleware(
      request("/login", {
        headers: { "x-altitutor-verified-user-id": "forged-user" },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-override-headers")).toBe("");
    expect(
      response.headers.get("x-middleware-request-x-altitutor-verified-user-id"),
    ).toBeNull();
  });

  it("redirects an anonymous protected request with return intent", async () => {
    mockGetClaims.mockResolvedValue({
      data: null,
      error: { name: "AuthSessionMissingError" },
    });
    const location = new URL(
      (await middleware(request("/practice?mode=timed"))).headers.get(
        "location",
      )!,
    );
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("redirect")).toBe("/practice?mode=timed");
  });

  it("clears a dead refresh-token session and redirects with return intent", async () => {
    mockGetClaims.mockImplementation(async () => {
      mockCreateServerClient.mock.calls[0]?.[2]?.cookies?.setAll?.(
        [
          {
            name: "student-auth",
            value: "",
            options: { path: "/", maxAge: 0 },
          },
        ],
        { Pragma: "no-cache" },
      );
      return {
        data: null,
        error: {
          name: "AuthApiError",
          code: "refresh_token_not_found",
          message: "Invalid Refresh Token: Refresh Token Not Found",
        },
      };
    });

    const response = await middleware(request("/practice?mode=timed"));
    const location = new URL(response.headers.get("location")!);

    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("redirect")).toBe("/practice?mode=timed");
    expect(response.headers.get("set-cookie")).toContain("student-auth=");
    expect(response.headers.get("pragma")).toBe("no-cache");
    expect(mockCaptureMessage).not.toHaveBeenCalledWith(
      "Middleware dependency unavailable",
      expect.anything(),
    );
  });

  it("retries once when claims verification reports JWT clock skew", async () => {
    jest.useFakeTimers();
    mockGetClaims
      .mockResolvedValueOnce({
        data: null,
        error: {
          name: "AuthInvalidJwtError",
          code: "bad_jwt",
          message: "JWT issued at future",
        },
      })
      .mockResolvedValueOnce({
        data: { claims: { sub: "student-1" } },
        error: null,
      });
    try {
      const pending = middleware(request("/dashboard"));
      await jest.advanceTimersByTimeAsync(1_000);
      const response = await pending;

      expect(response.status).toBe(200);
      expect(mockGetClaims).toHaveBeenCalledTimes(2);
      expect(mockCaptureMessage).toHaveBeenCalledWith(
        "Middleware JWT clock skew recovered",
        expect.objectContaining({
          tags: expect.objectContaining({
            app: "ucat-web",
            retry_outcome: "recovered",
          }),
        }),
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("redirects anonymous subscribe traffic to signup", async () => {
    mockGetClaims.mockResolvedValue({
      data: null,
      error: { name: "AuthSessionMissingError" },
    });
    const location = new URL(
      (await middleware(request("/subscribe?plan=unlimited"))).headers.get(
        "location",
      )!,
    );
    expect(location.pathname).toBe("/signup");
    expect(location.searchParams.get("redirect")).toBe(
      "/subscribe?plan=unlimited",
    );
  });

  it("allows authenticated public entry pages to resolve access server-side", async () => {
    expect((await middleware(request("/login"))).status).toBe(200);
    expect(mockGetClaims).toHaveBeenCalledTimes(1);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("returns an instrumented 503 for a claims dependency failure", async () => {
    mockGetClaims.mockResolvedValue({
      data: null,
      error: { name: "AuthUnknownError", code: "upstream" },
    });
    const response = await middleware(request("/dashboard"));
    expect(response.status).toBe(503);
    expect(mockCaptureMessage).toHaveBeenCalledWith(
      "Middleware dependency unavailable",
      expect.objectContaining({
        tags: expect.objectContaining({
          app: "ucat-web",
          supabase_error_code: "upstream",
        }),
      }),
    );
  });

  it.each([
    "/auth/callback?code=pkce",
    "/api/auth/session",
    "/api/ucat/profile",
  ])("skips session work for no-session path %s", async (path) => {
    expect((await middleware(request(path))).status).toBe(200);
    expect(mockCreateServerClient).not.toHaveBeenCalled();
  });

  it.each(["/dashboard", "/mobile-auth"])(
    "preserves refreshed cookies and Supabase response headers for %s even if diagnostics fail",
    async (path) => {
      const cookieName = getAuthCookieName();
      const isNativeIngress = path === "/mobile-auth";
      const incomingRequest = isNativeIngress
        ? request(path)
        : request(path, { headers: { cookie: `${cookieName}=synthetic-original` } });
      mockGetClaims.mockImplementation(async () => {
        mockCreateServerClient.mock.calls[0]?.[2]?.cookies?.setAll?.(
          [
            {
              name: cookieName,
              value: "rotated",
              options: { path: "/", httpOnly: true },
            },
          ],
          { Expires: "0" },
        );
        return { data: { claims: { sub: "student-1" } }, error: null };
      });
      const log = jest.spyOn(console, "info").mockImplementation(() => {
        throw new Error("Synthetic diagnostic sink failure");
      });
      try {
        const response = await middleware(incomingRequest);
        expect(log).toHaveBeenCalledTimes(isNativeIngress ? 1 : 0);
        if (isNativeIngress) {
          expect(log).toHaveBeenCalledWith(
            "[DEBUG-ucat-native-ingress-v1]",
            expect.objectContaining({ auth_cookie_present: false }),
          );
        }
        expect(response.status).toBe(200);
        expect(response.headers.get("set-cookie")).toContain(`${cookieName}=rotated`);
        expect(response.headers.get("expires")).toBe("0");
        expect(response.headers.get("x-middleware-request-cookie")).toContain(
          `${cookieName}=rotated`,
        );
      } finally {
        log.mockRestore();
      }
    },
  );
});
