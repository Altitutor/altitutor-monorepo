import type { NextRequest, NextResponse } from "next/server";
import { isAuthCookie } from "@/lib/supabase/auth-cookie";
import type { UcatPortalAccess } from "./portal-access";

function requestHostMatchesRoute(request: NextRequest, routeHost: string) {
  const host = request.headers.get("host");
  return host === null ? null : host === routeHost;
}

function nativeIngressOutcome(response: NextResponse, origin: string) {
  if (response.headers.get("x-middleware-next") === "1") return "forward";
  if (response.status === 503) return "unavailable";
  const location = response.headers.get("location");
  if (location && new URL(location, origin).pathname === "/login")
    return "login";
  return "other";
}

/** Complement the continuation probe without correlating requests or recording auth data. */
export function observeNativeAuthIngress(request: NextRequest) {
  if (request.method !== "GET" || request.nextUrl.pathname !== "/mobile-auth")
    return;
  try {
    // Session verification can update request cookies. Observe what arrived.
    const cookiePresent = request.cookies
      .getAll()
      .some(({ name }) => isAuthCookie(name));
    const hostMatchesRoute = requestHostMatchesRoute(
      request,
      request.nextUrl.host,
    );
    const origin = request.nextUrl.origin;
    return (response: NextResponse) => {
      try {
        // eslint-disable-next-line no-console -- Temporary bounded server probe (DEV-122).
        console.info("[DEBUG-ucat-native-ingress-v1]", {
          auth_cookie_present: cookiePresent,
          request_host_matches_route: hostMatchesRoute,
          outcome: nativeIngressOutcome(response, origin),
        });
      } catch {
        // A diagnostic sink failure must not change the middleware response.
      }
    };
  } catch {
    // Session verification proceeds even when diagnostics cannot read the request.
  }
}

/** Temporary DEV-261 probe. Remove after a real failing/successful boundary pair
 * supports an incident-shaped regression. Never pass URLs or auth data to logs.
 */
export function reportNativeContinuation(
  request: NextRequest,
  next: string,
  outcome: UcatPortalAccess["status"],
  response: NextResponse,
  startedAt: number,
): void {
  try {
    const route = new URL(request.url);
    if (new URL(next, route).pathname !== "/mobile-auth") return;
    const location = response.headers.get("location");
    const path = location ? new URL(location, route).pathname : null;
    const destination =
      path === "/mobile-auth" ? "native-return" :
      path === "/login" ? "login" :
      path === "/signup/complete" ? "signup-complete" :
      path === "/auth/staff-account" ? "staff-account" :
      response.status === 503 ? "unavailable" : "other";
    // eslint-disable-next-line no-console -- Temporary bounded server probe (DEV-261).
    console.info("[DEBUG-ucat-native-continue-v1]", {
      outcome,
      destination,
      auth_cookie_chunks: Math.min(8, request.cookies.getAll().filter(({ name }) => isAuthCookie(name)).length),
      request_host_matches_route: requestHostMatchesRoute(request, route.host),
      elapsed_ms: Math.min(60_000, Math.max(0, Date.now() - startedAt)),
    });
  } catch {
    // Diagnostics must never interrupt sign-in, including when a log sink fails.
  }
}
