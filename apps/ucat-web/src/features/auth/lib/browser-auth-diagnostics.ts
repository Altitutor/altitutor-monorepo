import { isAuthCookie } from "@/lib/supabase/auth-cookie";
import * as Sentry from "@sentry/nextjs";
import type { Database } from "@altitutor/shared";
import {
  isAuthApiError,
  isAuthRefreshDiscardedError,
  type Session,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { isMobileAuthBrowserContext } from "@/lib/privacy/mobile-auth-telemetry";
import type { SessionRecoveryObservation } from "@/lib/supabase/recover-transient-session";

type Operation = "password" | "refresh" | "profile" | "access" | "sessions";
type CredentialMode = "anonymous-key" | "bearer" | "missing" | "unknown";
type Boundary = {
  sequence: number;
  time_ms: number;
  kind:
    | "request-start"
    | "request-end"
    | "auth-event"
    | "session-start"
    | "session-end";
  cookie_present: boolean | null;
  online: boolean | null;
  visibility: "visible" | "hidden" | "unknown";
  operation?: Operation;
  request_sequence?: number;
  session_sequence?: number;
  credential_mode?: CredentialMode;
  fetch_credentials?: "omit" | "same-origin" | "include";
  elapsed_ms?: number;
  response_status?: number | null;
  response_received?: boolean;
  provider_request_id?: string;
  aborted?: boolean;
  auth_event?:
    | "INITIAL_SESSION"
    | "SIGNED_IN"
    | "SIGNED_OUT"
    | "TOKEN_REFRESHED"
    | "PASSWORD_RECOVERY"
    | "MFA_CHALLENGE_VERIFIED"
    | "USER_UPDATED"
    | "other";
  session_present?: boolean;
  previous_session_present?: boolean;
  session_error?: "none" | "refresh-discarded" | "other";
  session_threw?: boolean;
  local_sign_out_requested?: true;
};

const VIEW_OPERATIONS: Record<string, Operation> = {
  "/rest/v1/vstudent_profile": "profile",
  "/rest/v1/vstudent_ucat_my_access": "access",
  "/rest/v1/vstudent_sessions": "sessions",
  "/rest/v1/vstudent_operational_sessions": "sessions",
};

const MAX_HISTORY = 20;
const MAX_AGE_MS = 30_000;

function sessionUserId(session: Session | null) {
  try {
    return session?.user?.id;
  } catch {
    // Auth can return a session whose user storage is unavailable.
    return undefined;
  }
}

function providerRequestId(response: Response): string | undefined {
  // Cross-origin exposure varies. Only the two provider correlation headers,
  // containing a complete UUID, may leave the browser; arbitrary values cannot.
  for (const name of ["sb-request-id", "x-request-id"]) {
    const value = response.headers.get(name);
    if (
      value?.length === 36 &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      )
    ) {
      return value.toLowerCase();
    }
  }
  return undefined;
}

function environment(): Pick<
  Boundary,
  "cookie_present" | "online" | "visibility"
> {
  let cookiePresent: boolean | null = null;
  try {
    if (typeof document !== "undefined") {
      cookiePresent = document.cookie
        .split(";")
        .some((cookie) => isAuthCookie(cookie.trim().split("=", 1)[0]));
    }
  } catch {
    /* Cookie access can be disabled by the browser. */
  }
  const visibility =
    typeof document === "undefined" ? "unknown" : document.visibilityState;
  return {
    cookie_present: cookiePresent,
    online:
      typeof navigator !== "undefined" && typeof navigator.onLine === "boolean"
        ? navigator.onLine
        : null,
    visibility:
      visibility === "visible" || visibility === "hidden"
        ? visibility
        : "unknown",
  };
}

/** Token-free, bounded history for the two unresolved auth investigations.
 * The existing Supabase instrumentation remains the only error-event producer.
 */
export function createBrowserAuthDiagnostics(
  supabaseUrl: string,
  anonymousKey: string,
  fetcher: typeof fetch = (...args) => fetch(...args),
) {
  const origin = new URL(supabaseUrl).origin;
  const recent: Boundary[] = [];
  let sequence = 0;
  let requestSequence = 0;
  let sessionSequence = 0;
  let episode = { pendingSessions: 0 };
  const initialEpisode = episode;
  let retiredEpisode: typeof episode | undefined;
  let retiredAt = 0;
  let retirementEvent: Boundary | undefined;
  const refreshedSessions = new WeakMap<Session, typeof episode>();
  let signOutCalls = 0;
  let pendingSignOutCalls = 0;
  let userId: string | undefined;
  let previousSessionPresent = false;
  let droppedEntries = 0;
  let expiredEntries = 0;
  let lastRefresh: Boundary | undefined;
  let lastSession: Boundary | undefined;
  let lastAuthEvent: Boundary | undefined;
  let startupRefreshBeforeSignOut:
    | {
        refresh_sequence: number;
        response_status: number;
        sign_out_sequence: number;
      }
    | undefined;
  let lastRefreshOutcome:
    | { sequence: number; source: "auth-event"; outcome: "refreshed" }
    | {
        sequence: number;
        source: "get-session";
        outcome: "rejected";
        sdk_status: number;
        preceding_sign_out_sequence: number;
      }
    | undefined;
  let lastPresentSession: number | undefined;
  let lastRecovery:
    | (SessionRecoveryObservation & { sequence: number; time_ms: number })
    | undefined;
  let recoveryEpisode: typeof episode | undefined;
  const observedAt = new WeakMap<object, number>();
  let cookieGap:
    | {
        first: number;
        last: number;
        observations: number;
        restored: boolean;
        truncated: boolean;
      }
    | undefined;
  type Snapshot = {
    time: number;
    episode: typeof episode;
    context: Record<string, unknown>;
  };
  const authErrors = new WeakMap<object, Snapshot>();
  function snapshot(): Snapshot {
    const now = Date.now();
    const context: Record<string, unknown> = {
      version: 1,
      snapshot_time_ms: now,
      association: "sdk-error",
      history: {
        max_entries: MAX_HISTORY,
        max_age_ms: MAX_AGE_MS,
        dropped_entries: droppedEntries,
        expired_entries: expiredEntries,
      },
      pending_get_sessions: episode.pendingSessions,
    };
    if (lastRefresh && now - lastRefresh.time_ms <= MAX_AGE_MS)
      context.last_refresh = {
        ...lastRefresh,
        observed_age_ms: Math.max(0, now - lastRefresh.time_ms),
      };
    if (lastSession && now - lastSession.time_ms <= MAX_AGE_MS)
      context.last_session = {
        ...lastSession,
        observed_age_ms: Math.max(0, now - lastSession.time_ms),
        result: lastSession.session_threw
          ? "threw"
          : lastSession.session_error === "refresh-discarded"
            ? "refresh-discarded"
            : lastSession.session_error === "other"
              ? "error"
              : lastSession.session_present
                ? "present"
                : "missing",
      };
    if (
      lastPresentSession !== undefined &&
      now - lastPresentSession <= MAX_AGE_MS
    )
      context.last_present_session_age_ms = Math.max(
        0,
        now - lastPresentSession,
      );
    if (lastAuthEvent && now - lastAuthEvent.time_ms <= MAX_AGE_MS)
      context.last_auth_event = {
        ...lastAuthEvent,
        observed_age_ms: Math.max(0, now - lastAuthEvent.time_ms),
      };
    if (lastRecovery && now - lastRecovery.time_ms <= MAX_AGE_MS)
      context.recovery = {
        ...lastRecovery,
        observed_age_ms: Math.max(0, now - lastRecovery.time_ms),
      };
    if (cookieGap && now - cookieGap.last <= MAX_AGE_MS) {
      context.cookie_gap = {
        sampling: "boundary-observations",
        observed_span_ms: Math.max(0, cookieGap.last - cookieGap.first),
        last_observed_age_ms: Math.max(0, now - cookieGap.last),
        observations: cookieGap.observations,
        restored_observed: cookieGap.restored,
        window_truncated: cookieGap.truncated,
      };
    }
    recent
      .filter((entry) => now - entry.time_ms <= MAX_AGE_MS)
      .forEach((entry, index) => {
        context[`event_${String(index + 1).padStart(2, "0")}`] = { ...entry };
      });
    return { time: now, episode, context };
  }
  function rememberAuthError(error: object | null, began: number) {
    if (
      error &&
      recent.some(
        (entry) =>
          entry.sequence > began &&
          entry.kind === "request-end" &&
          (entry.operation === "password" || entry.operation === "refresh") &&
          (!entry.response_received || (entry.response_status ?? 0) >= 400),
      )
    ) {
      authErrors.set(error, snapshot());
    }
  }
  const observed = new WeakSet<SupabaseClient<Database>>();

  function resetEpisode(nextUserId: string | undefined) {
    retiredEpisode = episode;
    retiredAt = performance.now();
    retirementEvent = undefined;
    episode = { pendingSessions: 0 };
    userId = nextUserId;
    lastRefresh = undefined;
    lastSession = undefined;
    lastAuthEvent = undefined;
    startupRefreshBeforeSignOut = undefined;
    lastRefreshOutcome = undefined;
    lastPresentSession = undefined;
    lastRecovery = undefined;
    cookieGap = undefined;
    recent.length = 0;
  }

  function protectedReadWindow(start: Boundary) {
    const now = performance.now();
    let expiresAt = now + MAX_AGE_MS;
    function prior<T extends object>(observation: T | undefined) {
      const time = observation && observedAt.get(observation);
      if (time === undefined || now - time > MAX_AGE_MS) return undefined;
      expiresAt = Math.min(expiresAt, time + MAX_AGE_MS);
      return observation;
    }
    const refresh = prior(lastRefresh);
    const session = prior(lastSession);
    const authEvent = prior(lastAuthEvent);
    const recovery = prior(lastRecovery);
    const refreshOutcome = prior(lastRefreshOutcome);
    const startup = prior(startupRefreshBeforeSignOut);
    const data = {
      start_sequence: start.sequence,
      pending_get_sessions: episode.pendingSessions,
      ...(refresh
        ? {
            prior_refresh: {
              sequence: refresh.sequence,
              response_received: refresh.response_received,
              response_status: refresh.response_status,
            },
          }
        : {}),
      ...(session
        ? {
            prior_session: {
              sequence: session.sequence,
              session_present: session.session_present,
              session_error: session.session_error,
              session_threw: session.session_threw,
            },
          }
        : {}),
      ...(authEvent
        ? {
            prior_auth_event: {
              sequence: authEvent.sequence,
              auth_event: authEvent.auth_event,
              previous_session_present: authEvent.previous_session_present,
              session_present: authEvent.session_present,
              local_sign_out_requested: authEvent.local_sign_out_requested,
            },
          }
        : {}),
      ...(recovery
        ? {
            prior_recovery: {
              sequence: recovery.sequence,
              phase: recovery.phase,
              outcome: recovery.outcome,
            },
          }
        : {}),
      ...(refreshOutcome ? { refresh_session_outcome: refreshOutcome } : {}),
      ...(startup ? { startup_refresh_before_sign_out: startup } : {}),
    };
    return { data, expiresAt, episode };
  }
  type ReadWindow = ReturnType<typeof protectedReadWindow>;
  const failureWindows = new WeakMap<object, ReadWindow>();

  function record(
    fields: Omit<
      Boundary,
      "sequence" | "time_ms" | "cookie_present" | "online" | "visibility"
    >,
    currentEpisode = true,
  ) {
    if (isMobileAuthBrowserContext()) return;
    const entry: Boundary = {
      sequence: ++sequence,
      time_ms: Date.now(),
      ...environment(),
      ...fields,
    };
    if (!currentEpisode) return entry;
    observedAt.set(entry, performance.now());
    if (entry.kind === "request-end" && entry.operation === "refresh")
      lastRefresh = entry;
    if (entry.kind === "session-end") lastSession = entry;
    if (entry.kind === "auth-event") lastAuthEvent = entry;
    if (entry.session_present) lastPresentSession = entry.time_ms;
    while (recent.length && entry.time_ms - recent[0]!.time_ms > MAX_AGE_MS) {
      recent.shift();
      expiredEntries = Math.min(65_535, expiredEntries + 1);
    }
    if (entry.cookie_present === false) {
      if (!cookieGap || cookieGap.restored) {
        cookieGap = {
          first: entry.time_ms,
          last: entry.time_ms,
          observations: 1,
          restored: false,
          truncated: false,
        };
      } else if (entry.time_ms - cookieGap.first > MAX_AGE_MS) {
        cookieGap = {
          first: entry.time_ms,
          last: entry.time_ms,
          observations: 1,
          restored: false,
          truncated: true,
        };
      } else {
        cookieGap.last = entry.time_ms;
        cookieGap.observations = Math.min(255, cookieGap.observations + 1);
      }
    } else if (entry.cookie_present === true && cookieGap) {
      cookieGap.restored = true;
    }
    recent.push(entry);
    if (recent.length > MAX_HISTORY) {
      recent.shift();
      droppedEntries = Math.min(65_535, droppedEntries + 1);
    }
    return entry;
  }

  function recordFailure(entry: Boundary, window: ReadWindow | undefined) {
    if (window?.episode === episode && performance.now() <= window.expiresAt)
      failureWindows.set(entry, window);
    try {
      Sentry.addBreadcrumb({
        category: "ucat.auth.boundary",
        level: "info",
        data: entry,
      });
    } catch {
      /* Diagnostic transport must not change an auth result. */
    }
  }

  Sentry.addEventProcessor((event, hint) => {
    if (isMobileAuthBrowserContext()) return event;
    // Enrich the event's copy only. The scope and Replay retain the basic
    // breadcrumb, so an old breadcrumb cannot carry an expired auth window.
    const now = performance.now();
    const breadcrumbs = event.breadcrumbs?.map((breadcrumb) => {
      const data = breadcrumb.data;
      const window = data && failureWindows.get(data);
      return window && window.episode === episode && now <= window.expiresAt
        ? { ...breadcrumb, data: { ...data, client_window: window.data } }
        : breadcrumb;
    });
    if (breadcrumbs) event = { ...event, breadcrumbs };
    const mechanisms =
      event.exception?.values?.map((value) => value.mechanism?.type) ?? [];
    const original = hint.originalException;
    // PostgREST capture supplies no emitting request identity. Its breadcrumbs
    // carry observations keyed to each read, without an event-wide view match.
    const evidence =
      mechanisms.includes("auto.db.supabase.auth") &&
      typeof original === "object" &&
      original !== null
        ? authErrors.get(original)
        : undefined;
    if (
      !evidence ||
      evidence.episode !== episode ||
      Date.now() - evidence.time > MAX_AGE_MS
    )
      return event;
    return {
      ...event,
      contexts: { ...event.contexts, ucat_auth_boundary: evidence.context },
    };
  });

  const diagnosticFetch: typeof fetch = async (input, init) => {
    const request =
      typeof Request !== "undefined" && input instanceof Request
        ? input
        : undefined;
    let operation: Operation | undefined;
    try {
      const url = new URL(request?.url ?? String(input));
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      if (url.origin === origin) {
        if (method === "GET") operation = VIEW_OPERATIONS[url.pathname];
        if (method === "POST" && url.pathname === "/auth/v1/token") {
          const grant = url.searchParams.get("grant_type");
          if (grant === "password") operation = "password";
          if (grant === "refresh_token") operation = "refresh";
        }
      }
    } catch {
      /* Forward invalid URLs unchanged to the original fetch. */
    }
    if (!operation || isMobileAuthBrowserContext()) return fetcher(input, init);
    const headers = new Headers(init?.headers ?? request?.headers);
    const authorization = headers.get("authorization");
    const credentialMode: CredentialMode =
      authorization === `Bearer ${anonymousKey}`
        ? "anonymous-key"
        : authorization?.startsWith("Bearer ")
          ? "bearer"
          : authorization
            ? "unknown"
            : "missing";
    const fields = {
      operation,
      request_sequence: ++requestSequence,
      credential_mode: credentialMode,
      fetch_credentials:
        init?.credentials ?? request?.credentials ?? ("same-origin" as const),
    };
    const began = performance.now();
    const startedIn = episode;
    const start = record({ kind: "request-start", ...fields });
    const window =
      start && operation !== "password" && operation !== "refresh"
        ? protectedReadWindow(start)
        : undefined;
    try {
      const response = await fetcher(input, init);
      const end = record(
        {
          kind: "request-end",
          ...fields,
          elapsed_ms: Math.round(performance.now() - began),
          response_received: true,
          response_status: response.status,
          provider_request_id: providerRequestId(response),
          aborted: Boolean((init?.signal ?? request?.signal)?.aborted),
        },
        startedIn === episode,
      );
      if (end && response.status >= 400) recordFailure(end, window);
      return response;
    } catch (error) {
      const end = record(
        {
          kind: "request-end",
          ...fields,
          elapsed_ms: Math.round(performance.now() - began),
          response_received: false,
          response_status: null,
          aborted:
            Boolean((init?.signal ?? request?.signal)?.aborted) ||
            (error instanceof Error && error.name === "AbortError"),
        },
        startedIn === episode,
      );
      if (end) recordFailure(end, window);
      throw error;
    }
  };

  function observeClient(client: SupabaseClient<Database>) {
    if (observed.has(client)) return client;
    observed.add(client);
    client.auth.onAuthStateChange((event, session) => {
      if (isMobileAuthBrowserContext()) return;
      const allowedEvents = [
        "INITIAL_SESSION",
        "SIGNED_IN",
        "SIGNED_OUT",
        "TOKEN_REFRESHED",
        "PASSWORD_RECOVERY",
        "MFA_CHALLENGE_VERIFIED",
        "USER_UPDATED",
      ] as const;
      const authEvent =
        allowedEvents.find((allowed) => allowed === event) ?? "other";
      const nextUserId = sessionUserId(session);
      const discoversIdentity =
        userId === undefined && nextUserId !== undefined;
      // At startup the SDK can clear storage before getSession sees an error.
      // Keep only two ordered observations, with no causal or identity join.
      const startupRefresh =
        event === "SIGNED_OUT" &&
        !session &&
        episode === initialEpisode &&
        !lastAuthEvent &&
        !previousSessionPresent &&
        signOutCalls === 0
          ? lastRefresh
          : undefined;
      if (event === "SIGNED_OUT" || nextUserId !== userId)
        resetEpisode(nextUserId);
      const transition = record({
        kind: "auth-event",
        auth_event: authEvent,
        session_present: Boolean(session),
        previous_session_present: previousSessionPresent,
        ...(event === "SIGNED_OUT" && pendingSignOutCalls > 0
          ? { local_sign_out_requested: true }
          : {}),
      });
      previousSessionPresent = Boolean(session);
      if (event === "SIGNED_OUT") retirementEvent = transition;
      const refreshTime = startupRefresh && observedAt.get(startupRefresh);
      const refreshStatus = startupRefresh?.response_status;
      if (
        transition &&
        startupRefresh &&
        refreshTime !== undefined &&
        performance.now() - refreshTime <= MAX_AGE_MS &&
        refreshStatus != null &&
        refreshStatus >= 400 &&
        refreshStatus < 500
      ) {
        startupRefreshBeforeSignOut = {
          refresh_sequence: startupRefresh.sequence,
          response_status: refreshStatus,
          sign_out_sequence: transition.sequence,
        };
        observedAt.set(startupRefreshBeforeSignOut, refreshTime);
      }
      if (event === "TOKEN_REFRESHED" && session && transition) {
        if (discoversIdentity) refreshedSessions.set(session, episode);
        lastRefreshOutcome = {
          sequence: transition.sequence,
          source: "auth-event",
          outcome: "refreshed",
        };
        observedAt.set(lastRefreshOutcome, performance.now());
      }
    });
    const signOut = client.auth.signOut.bind(client.auth);
    client.auth.signOut = async (...args) => {
      signOutCalls += 1;
      pendingSignOutCalls += 1;
      try {
        return await signOut(...args);
      } finally {
        pendingSignOutCalls -= 1;
      }
    };
    const signIn = client.auth.signInWithPassword.bind(client.auth);
    client.auth.signInWithPassword = async function signInWithPassword(
      ...args
    ) {
      const began = sequence;
      const startedIn = episode;
      const result = await signIn(...args);
      if (startedIn === episode) rememberAuthError(result.error, began);
      return result;
    };
    const getSession = client.auth.getSession.bind(client.auth);
    client.auth.getSession = async function getSessionWithDiagnostics() {
      const began = sequence;
      const beganAt = performance.now();
      const currentSessionSequence = ++sessionSequence;
      const startedIn = episode;
      const signOutCallsAtStart = signOutCalls;
      startedIn.pendingSessions += 1;
      record({
        kind: "session-start",
        session_sequence: currentSessionSequence,
        previous_session_present: previousSessionPresent,
      });
      let result: Awaited<ReturnType<typeof getSession>>;
      try {
        result = await getSession();
      } catch (error) {
        startedIn.pendingSessions -= 1;
        record(
          {
            kind: "session-end",
            session_sequence: currentSessionSequence,
            elapsed_ms: Math.round(performance.now() - beganAt),
            session_error: "other",
            session_threw: true,
          },
          startedIn === episode,
        );
        throw error;
      }
      startedIn.pendingSessions -= 1;
      const session = result.data.session;
      const error = result.error;
      const signOutEvent = retirementEvent;
      const crossedRecentBoundary =
        startedIn === retiredEpisode &&
        performance.now() - retiredAt <= MAX_AGE_MS;
      // Keep only this SDK call's own outcome across the immediately adjacent
      // transition. Neither outcome assigns a network request to the event.
      const refreshRejected =
        !session &&
        crossedRecentBoundary &&
        signOutEvent &&
        !signOutEvent.local_sign_out_requested &&
        signOutCallsAtStart === signOutCalls &&
        isAuthApiError(error) &&
        (error.code === "refresh_token_not_found" ||
          error.code === "refresh_token_already_used") &&
        typeof error.status === "number" &&
        error.status >= 400 &&
        error.status < 500
          ? error.status
          : undefined;
      const completedRefresh =
        session &&
        crossedRecentBoundary &&
        refreshedSessions.get(session) === episode;
      if (
        startedIn !== episode &&
        !completedRefresh &&
        refreshRejected === undefined
      )
        return result;
      const nextUserId = sessionUserId(session);
      if (session && nextUserId !== userId) resetEpisode(nextUserId);
      const completion = record({
        kind: "session-end",
        session_sequence: currentSessionSequence,
        elapsed_ms: Math.round(performance.now() - beganAt),
        session_present: Boolean(result.data.session),
        previous_session_present: previousSessionPresent,
        session_error: !result.error
          ? "none"
          : isAuthRefreshDiscardedError(result.error)
            ? "refresh-discarded"
            : "other",
      });
      if (completion && signOutEvent && refreshRejected !== undefined) {
        lastRefreshOutcome = {
          sequence: completion.sequence,
          source: "get-session",
          outcome: "rejected",
          sdk_status: refreshRejected,
          preceding_sign_out_sequence: signOutEvent.sequence,
        };
        observedAt.set(lastRefreshOutcome, retiredAt);
      }
      previousSessionPresent = Boolean(result.data.session);
      if (startedIn === episode) rememberAuthError(result.error, began);
      return result;
    };
    return client;
  }

  function observeRecovery(observation: SessionRecoveryObservation) {
    if (isMobileAuthBrowserContext()) return;
    if (observation.phase === "start") recoveryEpisode = episode;
    const current = recoveryEpisode === episode;
    if (observation.phase === "end") recoveryEpisode = undefined;
    if (!current) return;
    lastRecovery = {
      ...observation,
      sequence: ++sequence,
      time_ms: Date.now(),
    };
    observedAt.set(lastRecovery, performance.now());
  }

  return { fetch: diagnosticFetch, observeClient, observeRecovery };
}
