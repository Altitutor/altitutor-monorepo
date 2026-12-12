import { getAuthCookieName } from "@/shared/lib/supabase/auth-cookie";
import { containsMobileAuthData } from "@/lib/privacy/mobile-auth-telemetry";
import * as Sentry from "@sentry/nextjs";
import {
  createDependencyEvidence,
  type DependencyEvidence,
  getClaimsWithJwtIssuedInFutureRetry,
  headersWithVerifiedUser,
  isUnauthenticatedSessionError,
  type Database,
} from "@altitutor/shared";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { instrumentSupabaseClient } from "@/lib/sentry/instrument-supabase-client";

const SESSION_DEADLINE_MS = 10_000;
const JWT_CLOCK_SKEW_RETRY_MS = 1_000;
const RETRY_AFTER_SECONDS = 5;
const LEGACY_DYNAMIC_PARAM_TYPES = new Set(["c", "ci", "oc", "d", "di"]);

type CookieToSet = {
  name: string;
  value: string;
  options?: Parameters<NextResponse["cookies"]["set"]>[2];
};

function forwardRequest(request: NextRequest, userId: string | null) {
  const headers = headersWithVerifiedUser(request.headers, userId);
  const authorization = request.headers.get("authorization");
  if (authorization) headers.set("authorization", authorization);
  const response = NextResponse.next({
    request: { headers },
  });
  if (containsMobileAuthData(request.url)) {
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
  }
  return response;
}

function hasLegacyRouterState(request: NextRequest): boolean {
  if (request.method !== "GET" || request.headers.get("rsc") !== "1") return false;

  const header = request.headers.get("next-router-state-tree");
  // Match the renderer's bound on the encoded header before parsing input.
  if (!header || header.length > 40_000) return false;

  let state: unknown;
  try {
    state = JSON.parse(decodeURIComponent(header));
  } catch {
    return false;
  }

  const pending: unknown[] = [state];
  while (pending.length > 0) {
    const node = pending.pop();
    if (!Array.isArray(node)) continue;

    const [segment, parallelRoutes] = node;
    if (
      Array.isArray(segment) &&
      segment.length === 3 &&
      typeof segment[0] === "string" &&
      typeof segment[1] === "string" &&
      LEGACY_DYNAMIC_PARAM_TYPES.has(segment[2])
    ) return true;

    if (parallelRoutes && typeof parallelRoutes === "object" && !Array.isArray(parallelRoutes)) {
      pending.push(...Object.values(parallelRoutes));
    }
  }
  return false;
}

function createDeadline(evidence: DependencyEvidence) {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout>;
  const expiration = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      evidence.deadlineExpired();
      controller.abort();
      reject(new Error("Student session dependency deadline exceeded"));
    }, SESSION_DEADLINE_MS);
  });
  return {
    fetch: (input: RequestInfo | URL, init: RequestInit = {}) =>
      evidence.fetch(fetch)(input, { ...init, signal: controller.signal }),
    race<T>(operation: PromiseLike<T>) {
      return Promise.race([Promise.resolve(operation), expiration]);
    },
    dispose: () => clearTimeout(timeout),
  };
}

function field(error: unknown, key: string) {
  if (typeof error !== "object" || error === null) return null;
  const value = (error as Record<string, unknown>)[key];
  return typeof value === "string" || typeof value === "number" ? String(value) : null;
}

function loginRedirect(origin: string, pathname: string, search: string) {
  const loginUrl = new URL("/login", origin);
  if (pathname !== "/") {
    const query = new URLSearchParams(search);
    if (query.has("_rsc")) {
      query.delete("_rsc");
      const remaining = query.toString();
      search = remaining ? `?${remaining}` : "";
    }
    loginUrl.searchParams.set("next", `${pathname}${search}`);
  }
  return NextResponse.redirect(loginUrl);
}

function applyMetadata(response: NextResponse, cookies: CookieToSet[], headers: Record<string, string>) {
  cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
  Object.entries(headers).forEach(([name, value]) => response.headers.set(name, value));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function unavailable(
  request: NextRequest,
  startedAt: number,
  error: unknown,
  cookies: CookieToSet[],
  headers: Record<string, string>,
  evidence: DependencyEvidence,
) {
  try {
    Sentry.captureMessage("Middleware dependency unavailable", {
      level: "error",
      fingerprint: ["middleware-dependency-unavailable", "student-web", "authentication"],
      tags: {
        app: "student-web",
        dependency_stage: "authentication",
        http_status: "503",
        supabase_error_code: field(error, "code") ?? field(error, "name") ?? "unknown",
      },
      extra: {
        dependency_evidence: evidence.snapshot(),
        elapsed_ms: Math.max(0, Date.now() - startedAt),
        error_message: field(error, "message"),
        request_method: request.method,
        request_path: request.nextUrl.pathname,
      },
    });
  } catch { /* Diagnostics must not affect the retryable response. */ }
  return applyMetadata(
    new NextResponse("Student portal services are temporarily unavailable. Please retry.", {
      status: 503,
      headers: { "Retry-After": String(RETRY_AFTER_SECONDS) },
    }),
    cookies,
    headers,
  );
}

function captureRecoveredClockSkew(startedAt: number) {
  Sentry.captureMessage("Middleware JWT clock skew recovered", {
    level: "warning",
    fingerprint: ["middleware-jwt-clock-skew", "student-web"],
    tags: {
      app: "student-web",
      dependency_stage: "authentication",
      retry_outcome: "recovered",
    },
    extra: { elapsed_ms: Math.max(0, Date.now() - startedAt) },
  });
}

/** Version-neutral auth core. Next 16 only needs this exported as `proxy`. */
export async function handleAuthRequest(request: NextRequest) {
  const startedAt = Date.now();
  const { pathname, search, origin } = request.nextUrl;
  if (request.method === "OPTIONS") return forwardRequest(request, null);

  if (pathname.startsWith("/auth/callback&")) {
    const redirectUrl = new URL(request.url);
    redirectUrl.pathname = "/auth/callback";
    redirectUrl.search = pathname.slice("/auth/callback&".length);
    return NextResponse.redirect(redirectUrl);
  }

  // Browser redemption must be reachable before it creates a cookie session.
  // The ticket stays in the URL fragment and is validated only by the exchange API.
  if (pathname === "/mobile-browser" || (pathname.startsWith("/b/m_") && pathname.slice(3).length !== 22)) {
    const response = forwardRequest(request, null);
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    if (pathname !== "/mobile-browser") response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  }

  const isPublic =
    pathname.startsWith("/login") ||
    pathname.startsWith("/forgot-password") ||
    pathname.startsWith("/reset-password") ||
    pathname.startsWith("/invite/") ||
    pathname.startsWith("/register/") ||
    pathname.startsWith("/r/") ||
    pathname.startsWith("/b/") ||
    pathname.startsWith("/auth/") ||
    pathname.startsWith("/form/") ||
    pathname.startsWith("/booking/trial-session") ||
    pathname.startsWith("/booking/subsidy") ||
    pathname.startsWith("/booking-success") ||
    pathname.startsWith("/sentry-example-page");
  if (pathname.startsWith("/api") || isPublic)
    return forwardRequest(request, null);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const cookies: CookieToSet[] = [];
  const responseHeaders: Record<string, string> = containsMobileAuthData(request.url)
    ? { "Referrer-Policy": "no-referrer" }
    : {};
  const evidence = createDependencyEvidence({ supabaseUrl, incomingSignal: request.signal, vercelId: request.headers.get("x-vercel-id") });
  if (!supabaseUrl || !supabaseAnonKey) {
    return unavailable(request, startedAt, { code: "missing_environment" }, cookies, responseHeaders, evidence);
  }

  const deadline = createDeadline(evidence);
  const supabase = instrumentSupabaseClient(
    createServerClient<Database>(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(updatedCookies, updatedHeaders) {
          updatedCookies.forEach(({ name, value }) => request.cookies.set(name, value));
          updatedCookies.forEach((cookie) => {
            const index = cookies.findIndex((current) => current.name === cookie.name);
            if (index >= 0) cookies[index] = cookie;
            else cookies.push(cookie);
          });
          Object.assign(responseHeaders, updatedHeaders);
        },
      },
      cookieOptions: { name: getAuthCookieName() },
      global: { fetch: deadline.fetch },
    }),
  );

  try {
    let claims: Awaited<ReturnType<typeof supabase.auth.getClaims>>;
    try {
      claims = await getClaimsWithJwtIssuedInFutureRetry(
        () => deadline.race(evidence.operation("get_claims", () => supabase.auth.getClaims())),
        () =>
          deadline.race(
            new Promise((resolve) =>
              setTimeout(resolve, JWT_CLOCK_SKEW_RETRY_MS),
            ),
          ),
        () => captureRecoveredClockSkew(startedAt),
      );
    } catch (error) {
      if (isUnauthenticatedSessionError(error)) {
        return applyMetadata(
          loginRedirect(origin, pathname, search),
          cookies,
          responseHeaders,
        );
      }
      return unavailable(request, startedAt, error, cookies, responseHeaders, evidence);
    }
    const missingSession = isUnauthenticatedSessionError(claims.error);
    if (claims.error && !missingSession) {
      return unavailable(request, startedAt, claims.error, cookies, responseHeaders, evidence);
    }
    const userId = claims.data?.claims?.sub;
    if (missingSession || !userId) {
      return applyMetadata(
        loginRedirect(origin, pathname, search),
        cookies,
        responseHeaders,
      );
    }
    if (pathname === "/") {
      return applyMetadata(NextResponse.redirect(new URL("/dashboard", origin)), cookies, responseHeaders);
    }
    // A client with the old three-field dynamic segment cannot apply a
    // current Flight response. A non-OK response triggers document navigation.
    const response = hasLegacyRouterState(request)
      ? new NextResponse(null, { status: 409 })
      : forwardRequest(request, userId);
    return applyMetadata(response, cookies, responseHeaders);
  } finally {
    deadline.dispose();
  }
}

export const middleware = handleAuthRequest;

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|\\.well-known/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map|txt|xml|json|woff|woff2)$).*)",
  ],
};
