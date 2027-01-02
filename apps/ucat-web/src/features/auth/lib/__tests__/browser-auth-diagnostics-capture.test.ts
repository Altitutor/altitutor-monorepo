/** @jest-environment node */
import * as Sentry from "@sentry/nextjs";
import { sentryWebCompatibilityOptions } from "@altitutor/shared";
import { createBrowserClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import type { Database } from "@altitutor/shared";
import { createBrowserAuthDiagnostics } from "../browser-auth-diagnostics";
import { filterExpectedUcatWebError } from "@/lib/sentry/before-send";
import { recoverTransientBrowserSession } from "@/lib/supabase/recover-transient-session";

const origin = "https://project.supabase.co";
const credential = "private-fixture-password@example.com";
const anonymousKey = "private-fixture-anonymous-key";
let events: Sentry.Event[];
let wireBodies: string[];

beforeAll(() => {
  Sentry.init({
    dsn: "https://public@sentry.invalid/1",
    defaultIntegrations: false,
    ...sentryWebCompatibilityOptions(),
    beforeSend: filterExpectedUcatWebError,
    transport: (options: Parameters<typeof Sentry.createTransport>[0]) =>
      Sentry.createTransport(options, async ({ body }) => {
        const wire =
          typeof body === "string" ? body : new TextDecoder().decode(body);
        wireBodies.push(wire);
        const [, ...items] = wire.split("\n");
        for (let index = 0; index + 1 < items.length; index += 2) {
          const header = JSON.parse(items[index]!);
          if (header.type === "event")
            events.push(JSON.parse(items[index + 1]!));
        }
        return { statusCode: 200 };
      }),
  });
});
beforeEach(() => {
  events = [];
  wireBodies = [];
  Sentry.getIsolationScope().clearBreadcrumbs();
  Sentry.getCurrentScope().clearBreadcrumbs();
});
afterAll(async () => {
  await Sentry.close(2000);
});

function clientWithDiagnostics(fetcher: typeof fetch) {
  const diagnostics = createBrowserAuthDiagnostics(
    origin,
    anonymousKey,
    fetcher,
  );
  const client = diagnostics.observeClient(
    createClient<Database>(origin, anonymousKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: diagnostics.fetch },
    }),
  );
  Sentry.instrumentSupabaseClient(client);
  return client;
}

function boundaries(event: Sentry.Event) {
  return Object.values(event.contexts?.ucat_auth_boundary ?? {}).filter(
    (value) => typeof value === "object" && value !== null,
  );
}

function expectPrivateFieldsAbsent() {
  const serialized = wireBodies.join("\n");
  expect(serialized).not.toContain(credential);
  expect(serialized).not.toContain(anonymousKey);
  expect(serialized).not.toContain("grant_type=");
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function observedReadFixture() {
  const requests = new Map<string, ReturnType<typeof deferred<Response>>>();
  const started = new Map<string, ReturnType<typeof deferred<void>>>();
  let refreshStatus = 503;
  let refreshResponse: Promise<Response> | undefined;
  let emit!: (event: AuthChangeEvent, session: Session | null) => void;
  const diagnostics = createBrowserAuthDiagnostics(
    origin,
    anonymousKey,
    async (input) => {
      const { pathname } = new URL(String(input));
      if (pathname === "/auth/v1/token")
        return (
          refreshResponse ??
          new Response(null, {
            status: refreshStatus,
            headers: { "x-request-id": credential },
          })
        );
      started.get(pathname)!.resolve();
      return requests.get(pathname)!.promise;
    },
  );
  const client = createClient<Database>(origin, anonymousKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: diagnostics.fetch },
  });
  // Drive the auth observation callbacks without issuing or storing credentials.
  const getSession = jest
    .spyOn(client.auth, "getSession")
    .mockResolvedValue({ data: { session: null }, error: null });
  jest
    .spyOn(client.auth, "onAuthStateChange")
    .mockImplementation((callback) => {
      emit = callback;
      return {
        data: { subscription: { id: "fixture", callback, unsubscribe() {} } },
      };
    });
  diagnostics.observeClient(client);
  Sentry.instrumentSupabaseClient(client);
  return {
    client,
    getSession,
    changeIdentity(event: AuthChangeEvent, id?: string) {
      emit(
        event,
        id === undefined
          ? null
          : {
              access_token: credential,
              refresh_token: credential,
              expires_in: 120,
              token_type: "bearer",
              user: {
                id,
                aud: "authenticated",
                created_at: "",
                app_metadata: {},
                user_metadata: {},
              },
            },
      );
    },
    recover(phase: "start" | "end") {
      diagnostics.observeRecovery({
        phase,
        trigger: "missing-session",
        attempt_count: phase === "end" ? 1 : 0,
        elapsed_ms: 0,
        ...(phase === "end" ? { outcome: "missing" } : {}),
      });
    },
    async refresh(status: number, pending?: Promise<Response>) {
      refreshStatus = status;
      refreshResponse = pending;
      return diagnostics.fetch(
        `${origin}/auth/v1/token?grant_type=refresh_token`,
        {
          method: "POST",
          body: credential,
          headers: { Authorization: `Bearer ${credential}` },
        },
      );
    },
    read(
      view:
        | "vstudent_ucat_my_access"
        | "vstudent_profile"
        | "vstudent_operational_sessions",
    ) {
      const pathname = `/rest/v1/${view}`;
      const response = deferred<Response>();
      const requestStarted = deferred<void>();
      started.set(pathname, requestStarted);
      requests.set(pathname, response);
      const result = client
        .from(view)
        .select("id")
        .filter("id", "eq", credential)
        .retry(false)
        .then((value) => value);
      return { response, result, started: requestStarted.promise };
    },
  };
}

function httpFailure(message: string) {
  return new Response(JSON.stringify({ code: "42501", message }), {
    status: 401,
    headers: { "Content-Type": "application/json", "x-request-id": credential },
  });
}

function serializedFailure(message: string, requestSequence: number) {
  const event = events.find((candidate) =>
    candidate.exception?.values?.[0]?.value?.includes(message),
  );
  expect(event).toBeDefined();
  expect(event?.contexts).not.toHaveProperty("ucat_auth_boundary");
  const matches = event?.breadcrumbs?.filter(
    ({ category, data }) =>
      category === "ucat.auth.boundary" &&
      data?.request_sequence === requestSequence,
  );
  expect(matches).toHaveLength(1);
  return matches![0]!.data!;
}

async function sdkSessionFixture(mode: "success" | "rejected" | "manual") {
  const values = new Map<string, string>();
  const session = {
    access_token: credential,
    refresh_token: "private-fixture-refresh",
    token_type: "bearer",
    expires_in: 120,
    user: { id: "private-fixture-user", aud: "authenticated" },
  };
  const fetcher: typeof fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/auth/v1/logout")
      return new Response(null, { status: 204 });
    if (url.pathname === "/auth/v1/token") {
      if (
        url.searchParams.get("grant_type") === "refresh_token" &&
        mode === "rejected"
      )
        return Response.json(
          {
            code: "refresh_token_not_found",
            message: "fixture refresh rejected",
          },
          {
            status: 400,
            headers: { "X-Supabase-Api-Version": "2024-01-01" },
          },
        );
      return Response.json(session);
    }
    return httpFailure("permission denied for view vstudent_profile");
  };
  const auth = {
    autoRefreshToken: false,
    persistSession: true,
    storage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    },
  };
  const issuer = createClient<Database>(origin, anonymousKey, {
    auth,
    global: { fetch: fetcher },
  });
  const login = await issuer.auth.signInWithPassword({
    email: credential,
    password: credential,
  });
  expect(login.error).toBeNull();
  const clock = jest
    .spyOn(Date, "now")
    .mockReturnValue(Date.now() + (mode === "manual" ? 0 : 121_000));
  const diagnostics = createBrowserAuthDiagnostics(
    origin,
    anonymousKey,
    fetcher,
  );
  const client = diagnostics.observeClient(
    createClient<Database>(origin, anonymousKey, {
      auth,
      global: { fetch: diagnostics.fetch },
    }),
  );
  Sentry.instrumentSupabaseClient(client);
  return { client, clock };
}

it.each(["success", "rejected", "manual"] as const)(
  "serializes only the installed SDK's observed session outcome for %s",
  async (mode) => {
    const { client, clock } = await sdkSessionFixture(mode);
    try {
      if (mode === "manual") {
        expect((await client.auth.getSession()).data.session).not.toBeNull();
        expect((await client.auth.signOut()).error).toBeNull();
      } else {
        const result = await client.auth.getSession();
        if (mode === "success") {
          expect(result.error).toBeNull();
          expect(result.data.session).not.toBeNull();
        } else {
          expect(result.error).toMatchObject({
            code: "refresh_token_not_found",
            status: 400,
          });
          expect(result.data.session).toBeNull();
        }
      }
      await client.from("vstudent_profile").select("id");
      await Sentry.flush(2000);
      const window = serializedFailure(
        "permission denied for view vstudent_profile",
        mode === "manual" ? 1 : 2,
      ).client_window;
      if (mode === "success") {
        expect(window.refresh_session_outcome).toMatchObject({
          source: "auth-event",
          outcome: "refreshed",
        });
        expect(window.prior_session).toMatchObject({ session_present: true });
      } else if (mode === "rejected") {
        expect(window.refresh_session_outcome).toMatchObject({
          source: "get-session",
          outcome: "rejected",
          sdk_status: 400,
        });
        expect(
          window.refresh_session_outcome.preceding_sign_out_sequence,
        ).toBeLessThan(window.refresh_session_outcome.sequence);
      } else {
        expect(window.prior_auth_event).toMatchObject({
          auth_event: "SIGNED_OUT",
          local_sign_out_requested: true,
        });
        expect(window).not.toHaveProperty("refresh_session_outcome");
      }
      expect(window).not.toHaveProperty("prior_refresh");
      expectPrivateFieldsAbsent();
      expect(wireBodies.join("\n")).not.toMatch(
        /private-fixture-(refresh|user)/,
      );
    } finally {
      clock.mockRestore();
    }
  },
);

it.each(["expired", "valid", "replacement"] as const)(
  "serializes browser-default startup refresh in the %s fixture",
  async (mode) => {
    const cookieName = `student-auth-startup-fixture-${mode}`;
    const cookies = new Map<string, string>();
    const cookieAdapter = {
      getAll: () => [...cookies].map(([name, value]) => ({ name, value })),
      setAll: (changes: Array<{ name: string; value: string }>) => {
        for (const { name, value } of changes) {
          if (value) cookies.set(name, value);
          else cookies.delete(name);
        }
      },
    };
    let passwordCalls = 0;
    let refreshCalls = 0;
    const startupSteps: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === "/auth/v1/token") {
        if (url.searchParams.get("grant_type") === "refresh_token") {
          refreshCalls += 1;
          startupSteps.push("refresh");
          return Response.json(
            {
              error_code: "refresh_token_not_found",
              message: "fixture startup refresh rejected",
            },
            { status: 400 },
          );
        }
        passwordCalls += 1;
        return Response.json({
          access_token: credential,
          refresh_token: "private-fixture-startup-refresh",
          token_type: "bearer",
          expires_in: 120,
          user: {
            id: `private-fixture-startup-user-${passwordCalls}`,
            aud: "authenticated",
          },
        });
      }
      if (url.pathname === "/auth/v1/logout")
        return new Response(null, { status: 204 });
      return httpFailure(
        passwordCalls > 1
          ? "fixture replacement view denied"
          : "permission denied for view vstudent_profile",
      );
    };
    const options = {
      cookies: cookieAdapter,
      cookieOptions: { name: cookieName },
      isSingleton: false,
    };
    const issuer = createBrowserClient<Database>(origin, anonymousKey, {
      ...options,
      cookieOptions: { name: `${cookieName}-issuer` },
      global: { fetch: fetcher },
    });
    const credentials = { email: credential, password: credential };
    expect(
      (await issuer.auth.signInWithPassword(credentials)).error,
    ).toBeNull();
    expect(cookies.size).toBeGreaterThan(0);
    for (const [name, value] of [...cookies]) {
      cookies.delete(name);
      cookies.set(name.replace(`${cookieName}-issuer`, cookieName), value);
    }
    const clock = jest
      .spyOn(Date, "now")
      .mockReturnValue(Date.now() + (mode === "valid" ? 60_000 : 121_000));
    const monotonic = jest.spyOn(performance, "now").mockReturnValue(10);
    const browserDocument = {
      visibilityState: "hidden",
      get cookie() {
        return cookieAdapter
          .getAll()
          .map(({ name, value }) => `${name}=${value}`)
          .join("; ");
      },
    };
    const browserGlobals = {
      window: {
        document: browserDocument,
        location: new URL("https://ucat.example/dashboard"),
        addEventListener: (name: string) => {
          if (name === "visibilitychange")
            startupSteps.push("visibility-listener");
        },
        removeEventListener: jest.fn(),
      },
      document: browserDocument,
      BroadcastChannel: undefined,
    };
    const previousGlobals = Object.keys(browserGlobals).map(
      (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
    );
    for (const [key, value] of Object.entries(browserGlobals))
      Object.defineProperty(globalThis, key, { configurable: true, value });

    const diagnostics = createBrowserAuthDiagnostics(
      origin,
      anonymousKey,
      fetcher,
    );
    // The SSR factory enables auto-refresh by default when browser globals are
    // present. A hidden document keeps the recurring timer out of this test.
    const client = diagnostics.observeClient(
      createBrowserClient<Database>(origin, anonymousKey, {
        ...options,
        global: { fetch: diagnostics.fetch },
      }),
    );
    Sentry.instrumentSupabaseClient(client);
    const initialized = deferred<void>();
    const notifications: AuthChangeEvent[] = [];
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event) => {
      notifications.push(event);
      if (event === "INITIAL_SESSION") initialized.resolve();
    });
    try {
      await initialized.promise;
      expect(refreshCalls).toBe(1);
      expect(startupSteps).toEqual(["refresh", "visibility-listener"]);
      const result = await client.auth.getSession();
      if (mode !== "valid") {
        expect(notifications).toEqual(["SIGNED_OUT", "INITIAL_SESSION"]);
        expect(result).toEqual({ data: { session: null }, error: null });
        expect(cookies.size).toBe(0);
      } else {
        expect(notifications).toEqual(["INITIAL_SESSION"]);
        expect(result.data.session).not.toBeNull();
        expect((await client.auth.signOut()).error).toBeNull();
      }
      await client.from("vstudent_profile").select("id");
      await Sentry.flush(2000);
      const failure = serializedFailure(
        "permission denied for view vstudent_profile",
        2,
      );
      const clientWindow = failure.client_window;
      expect(clientWindow).not.toHaveProperty("refresh_session_outcome");
      expect(clientWindow).not.toHaveProperty("prior_refresh");
      if (mode !== "valid") {
        const startup = clientWindow.startup_refresh_before_sign_out;
        expect(startup).toMatchObject({ response_status: 400 });
        expect(startup.refresh_sequence).toBeLessThan(
          startup.sign_out_sequence,
        );
        expect(startup.sign_out_sequence).toBeLessThan(
          clientWindow.start_sequence,
        );

        if (mode === "replacement") {
          expect(
            (await client.auth.signInWithPassword(credentials)).error,
          ).toBeNull();
          await client.from("vstudent_profile").select("id");
          await Sentry.flush(2000);
          const next = serializedFailure(
            "fixture replacement view denied",
            4,
          ).client_window;
          expect(next.prior_auth_event).toMatchObject({
            auth_event: "SIGNED_IN",
          });
          expect(next).not.toHaveProperty("startup_refresh_before_sign_out");
          expect(
            serializedFailure("fixture replacement view denied", 2),
          ).not.toHaveProperty("client_window");
        } else {
          monotonic.mockReturnValue(30_011);
          Sentry.captureException(new Error("fixture later capture"));
          await Sentry.flush(2000);
          expect(
            serializedFailure("fixture later capture", 2),
          ).not.toHaveProperty("client_window");
        }
      } else {
        expect(clientWindow.prior_auth_event).toMatchObject({
          auth_event: "SIGNED_OUT",
          local_sign_out_requested: true,
        });
        expect(clientWindow).not.toHaveProperty(
          "startup_refresh_before_sign_out",
        );
      }
      expectPrivateFieldsAbsent();
      expect(wireBodies.join("\n")).not.toMatch(
        /private-fixture-startup|student-auth-startup-fixture/,
      );
    } finally {
      subscription.unsubscribe();
      await client.auth.stopAutoRefresh();
      for (const [key, descriptor] of previousGlobals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
      monotonic.mockRestore();
      clock.mockRestore();
    }
  },
);

it("keeps a late same-view denial from borrowing the new episode context", async () => {
  const fixture = observedReadFixture();
  const message = "permission denied for view vstudent_profile";
  fixture.changeIdentity("SIGNED_IN", "private-fixture-identity-a");
  fixture.changeIdentity("TOKEN_REFRESHED", "private-fixture-identity-a");
  const old = fixture.read("vstudent_profile");
  await old.started;
  fixture.changeIdentity("SIGNED_IN", "private-fixture-identity-b");
  const next = fixture.read("vstudent_profile");
  await next.started;
  next.response.resolve(httpFailure(message));
  await next.result;
  await Sentry.flush(2000);
  old.response.resolve(httpFailure(message));
  await old.result;
  await Sentry.flush(2000);
  expect(events).toHaveLength(2);
  const late = events.at(-1)!;
  expect(late.contexts).not.toHaveProperty("ucat_auth_boundary");
  const byRequest = late.breadcrumbs?.filter(
    ({ category }) => category === "ucat.auth.boundary",
  );
  expect(
    byRequest?.find(({ data }) => data?.request_sequence === 1)?.data,
  ).toMatchObject({ response_status: 401 });
  expect(
    byRequest?.find(({ data }) => data?.request_sequence === 1)?.data,
  ).not.toHaveProperty("client_window");
  const newWindow = byRequest?.find(({ data }) => data?.request_sequence === 2)
    ?.data?.client_window;
  expect(newWindow).toMatchObject({
    prior_auth_event: { auth_event: "SIGNED_IN" },
  });
  expect(newWindow).not.toHaveProperty("refresh_session_outcome");
  expectPrivateFieldsAbsent();
});

it("serializes each concurrent read's own prior client window when custom context is absent", async () => {
  const wallClock = jest.spyOn(Date, "now").mockReturnValue(100_000);
  const monotonic = jest.spyOn(performance, "now").mockReturnValue(10);
  try {
    const fixture = observedReadFixture();
    fixture.changeIdentity("SIGNED_IN", "private-fixture-identity-a");
    await fixture.refresh(503);
    const access = fixture.read("vstudent_ucat_my_access");
    await access.started;

    const pending =
      deferred<Awaited<ReturnType<typeof fixture.client.auth.getSession>>>();
    fixture.getSession.mockReturnValueOnce(pending.promise);
    const sessionResult = fixture.client.auth.getSession();
    fixture.recover("start");
    fixture.recover("end");
    await fixture.refresh(200);
    const profile = fixture.read("vstudent_profile");
    await profile.started;
    pending.resolve({ data: { session: null }, error: null });
    await sessionResult;

    profile.response.reject(new TypeError("fixture transport rejection"));
    await profile.result;
    access.response.resolve(httpFailure("fixture access rejection"));
    await access.result;
    await Sentry.flush(2000);

    const accessFailure = serializedFailure("fixture access rejection", 2);
    expect(accessFailure).toMatchObject({
      operation: "access",
      response_received: true,
      response_status: 401,
      client_window: {
        pending_get_sessions: 0,
        prior_refresh: { response_received: true, response_status: 503 },
        prior_auth_event: { auth_event: "SIGNED_IN", session_present: true },
      },
    });
    expect(accessFailure.client_window).not.toHaveProperty("prior_recovery");
    const profileFailure = serializedFailure("fixture transport rejection", 4);
    expect(profileFailure).toMatchObject({
      operation: "profile",
      response_received: false,
      response_status: null,
      client_window: {
        pending_get_sessions: 1,
        prior_refresh: { response_received: true, response_status: 200 },
        prior_auth_event: { auth_event: "SIGNED_IN", session_present: true },
        prior_recovery: { phase: "end", outcome: "missing" },
      },
    });
    const earlier = accessFailure.client_window;
    const later = profileFailure.client_window;
    expect(earlier.start_sequence).toBeLessThan(later.prior_recovery.sequence);
    expect(later.prior_auth_event.sequence).toBeLessThan(
      earlier.prior_refresh.sequence,
    );
    expect(later.prior_recovery.sequence).toBeLessThan(
      later.prior_refresh.sequence,
    );
    expect(later.prior_refresh.sequence).toBeLessThan(
      later.prior_session.sequence,
    );
    expect(later.prior_session.sequence).toBeLessThan(later.start_sequence);
    expect(later.start_sequence).toBeLessThan(profileFailure.sequence);
    expect(profileFailure.sequence).toBeLessThan(accessFailure.sequence);
    expect(profileFailure.time_ms).toBe(accessFailure.time_ms);
    expectPrivateFieldsAbsent();
    expect(wireBodies.join("\n")).not.toContain("private-fixture-identity");

    const slow = fixture.read("vstudent_operational_sessions");
    await slow.started;
    monotonic.mockReturnValue(30_011);
    slow.response.resolve(httpFailure("fixture slow rejection"));
    await slow.result;
    await Sentry.flush(2000);
    expect(serializedFailure("fixture slow rejection", 5)).not.toHaveProperty(
      "client_window",
    );
    expect(serializedFailure("fixture slow rejection", 2)).not.toHaveProperty(
      "client_window",
    );
    expect(serializedFailure("fixture slow rejection", 4)).not.toHaveProperty(
      "client_window",
    );
  } finally {
    monotonic.mockRestore();
    wallClock.mockRestore();
  }
});

it("fences retained and in-flight read windows at sign-out and a direct identity change", async () => {
  const fixture = observedReadFixture();
  fixture.changeIdentity("SIGNED_IN", "private-fixture-identity-a");
  await fixture.refresh(503);
  const first = fixture.read("vstudent_ucat_my_access");
  await first.started;
  first.response.resolve(httpFailure("fixture first rejection"));
  await first.result;
  await Sentry.flush(2000);
  expect(serializedFailure("fixture first rejection", 2)).toHaveProperty(
    "client_window",
  );

  const pending =
    deferred<Awaited<ReturnType<typeof fixture.client.auth.getSession>>>();
  fixture.getSession.mockReturnValueOnce(pending.promise);
  const sessionResult = fixture.client.auth.getSession();
  const pendingRefresh = deferred<Response>();
  const oldRefresh = fixture.refresh(200, pendingRefresh.promise);
  fixture.recover("start");
  const pendingRead = fixture.read("vstudent_profile");
  await pendingRead.started;
  fixture.changeIdentity("SIGNED_OUT");
  pending.resolve({ data: { session: null }, error: null });
  pendingRefresh.resolve(new Response(null, { status: 200 }));
  await sessionResult;
  await oldRefresh;
  fixture.recover("end");
  pendingRead.response.reject(new TypeError("fixture crossed sign-out"));
  await pendingRead.result;
  await Sentry.flush(2000);
  expect(serializedFailure("fixture crossed sign-out", 2)).not.toHaveProperty(
    "client_window",
  );
  expect(serializedFailure("fixture crossed sign-out", 4)).not.toHaveProperty(
    "client_window",
  );

  const anonymous = fixture.read("vstudent_profile");
  await anonymous.started;
  anonymous.response.resolve(httpFailure("fixture signed-out rejection"));
  await anonymous.result;
  await Sentry.flush(2000);
  const signedOut = serializedFailure(
    "fixture signed-out rejection",
    5,
  ).client_window;
  expect(signedOut).toMatchObject({
    pending_get_sessions: 0,
    prior_auth_event: { auth_event: "SIGNED_OUT", session_present: false },
  });
  expect(signedOut).not.toHaveProperty("prior_recovery");
  expect(signedOut).not.toHaveProperty("prior_refresh");

  fixture.changeIdentity("SIGNED_IN", "private-fixture-identity-a");
  await fixture.refresh(200);
  fixture.changeIdentity("SIGNED_IN", "private-fixture-identity-b");
  const replacement = fixture.read("vstudent_operational_sessions");
  await replacement.started;
  replacement.response.resolve(httpFailure("fixture new identity rejection"));
  await replacement.result;
  await Sentry.flush(2000);
  const switched = serializedFailure(
    "fixture new identity rejection",
    7,
  ).client_window;
  expect(switched).toMatchObject({
    prior_auth_event: {
      auth_event: "SIGNED_IN",
      previous_session_present: true,
      session_present: true,
    },
  });
  expect(switched).not.toHaveProperty("prior_refresh");
  expect(
    serializedFailure("fixture new identity rejection", 5),
  ).not.toHaveProperty("client_window");
  expectPrivateFieldsAbsent();
  expect(wireBodies.join("\n")).not.toContain("private-fixture-identity");
});

it("preserves the existing invalid-credentials filter through the real SDK capture pipeline", async () => {
  const fetcher = jest
    .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockResolvedValue(
      new Response(
        JSON.stringify({
          message: "Invalid login credentials",
          code: "invalid_credentials",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      ),
    );
  const client = clientWithDiagnostics(fetcher);
  const result = await client.auth.signInWithPassword({
    email: credential,
    password: credential,
  });
  expect(result.error?.message).toBe("Invalid login credentials");
  await Sentry.flush(2000);
  expect(events).toHaveLength(0);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("enriches each actual SDK auth capture once using its own error snapshot", async () => {
  const fetcher = jest
    .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockRejectedValue(new TypeError("Failed to fetch"));
  const client = clientWithDiagnostics(fetcher);
  for (let i = 0; i < 2; i += 1) {
    const result = await client.auth.signInWithPassword({
      email: credential,
      password: credential,
    });
    expect(result.error?.name).toBe("AuthRetryableFetchError");
  }
  await Sentry.flush(2000);
  expect(events).toHaveLength(2);
  for (const [index, event] of events.entries()) {
    expect(event.exception?.values?.[0]?.mechanism?.type).toBe(
      "auto.db.supabase.auth",
    );
    expect(event.contexts?.ucat_auth_boundary).toMatchObject({
      version: 1,
      association: "sdk-error",
    });
    expect(
      boundaries(event).filter(
        (value) => "kind" in value && value.kind === "request-end",
      ),
    ).toHaveLength(index + 1);
    expect(boundaries(event)).toContainEqual(
      expect.objectContaining({
        kind: "request-end",
        operation: "password",
        response_received: false,
        response_status: null,
        credential_mode: "anonymous-key",
        request_sequence: index + 1,
      }),
    );
  }
  expect(fetcher).toHaveBeenCalledTimes(2);
  expectPrivateFieldsAbsent();
});

it("keeps immutable snapshots on concurrent SDK auth errors and never enriches an unrelated capture", async () => {
  const rejects: ((error: Error) => void)[] = [];
  const client = clientWithDiagnostics(
    () => new Promise<Response>((_resolve, reject) => rejects.push(reject)),
  );
  const first = client.auth.signInWithPassword({
    email: credential,
    password: credential,
  });
  const second = client.auth.signInWithPassword({
    email: credential,
    password: credential,
  });
  while (rejects.length < 2)
    await new Promise((resolve) => setTimeout(resolve, 0));
  rejects[1]!(new TypeError("Failed to fetch"));
  await second;
  await Sentry.flush(2000);
  expect(events).toHaveLength(1);
  const firstCapturedContext = JSON.stringify(
    events[0]?.contexts?.ucat_auth_boundary,
  );
  rejects[0]!(new TypeError("Load failed"));
  await first;
  Sentry.captureException(new Error("unrelated-concurrent-fixture"));
  await Sentry.flush(2000);
  expect(events).toHaveLength(3);
  expect(JSON.stringify(events[0]?.contexts?.ucat_auth_boundary)).toBe(
    firstCapturedContext,
  );
  const authEvents = events.filter(
    (event) =>
      event.exception?.values?.[0]?.mechanism?.type === "auto.db.supabase.auth",
  );
  expect(authEvents).toHaveLength(2);
  for (const event of authEvents)
    expect(event.contexts?.ucat_auth_boundary?.association).toBe("sdk-error");
  expect(
    events.find(
      (event) =>
        event.exception?.values?.[0]?.value === "unrelated-concurrent-fixture",
    )?.contexts,
  ).not.toHaveProperty("ucat_auth_boundary");
  expectPrivateFieldsAbsent();
});

it("keeps per-read breadcrumbs without assigning a context to SDK view captures", async () => {
  const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(
    async (input) => {
      const view = new URL(String(input)).pathname.slice("/rest/v1/".length);
      return new Response(
        JSON.stringify({
          code: "42501",
          message: `permission denied for view ${view}`,
          details: null,
          hint: null,
        }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      );
    },
  );
  const client = clientWithDiagnostics(fetcher);
  await Promise.all([
    client.from("vstudent_profile").select("id"),
    client.from("vstudent_ucat_my_access").select("id"),
    client.from("vstudent_operational_sessions").select("id"),
  ]);
  Sentry.captureException(new Error("unrelated fixture"));
  await Sentry.flush(2000);
  expect(events).toHaveLength(4);
  const captured = events.filter(
    (event) =>
      event.exception?.values?.[0]?.mechanism?.type ===
      "auto.db.supabase.postgres",
  );
  expect(captured).toHaveLength(3);
  for (const event of captured) {
    expect(event.contexts).not.toHaveProperty("ucat_auth_boundary");
  }
  expect(
    events
      .at(-1)
      ?.breadcrumbs?.filter(
        ({ category, data }) =>
          category === "ucat.auth.boundary" && data?.response_status === 401,
      )
      .map(({ data }) => data?.operation)
      .sort(),
  ).toEqual(["access", "profile", "sessions"]);
  expect(
    events.find(
      (event) => event.exception?.values?.[0]?.value === "unrelated fixture",
    )?.contexts,
  ).not.toHaveProperty("ucat_auth_boundary");
  expect(fetcher).toHaveBeenCalledTimes(3);
  expectPrivateFieldsAbsent();
});

it.each([
  { throwFromObserver: false, restoreSession: false },
  { throwFromObserver: true, restoreSession: false },
  { throwFromObserver: false, restoreSession: true },
])(
  "serializes refresh and recovery outcome $restoreSession with throwing observer $throwFromObserver after rollover",
  async ({ throwFromObserver, restoreSession }) => {
    const values = new Map<string, string>();
    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const token = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: "private-fixture-user", role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.test`;
    const session = {
      access_token: token,
      refresh_token: credential,
      token_type: "bearer",
      expires_in: 3600,
      user: {
        id: "private-fixture-user",
        aud: "authenticated",
        role: "authenticated",
      },
    };
    let denyViews = false;
    const fetcher: typeof fetch = async (input) => {
      const path = new URL(String(input)).pathname;
      const body =
        path === "/auth/v1/user"
          ? session.user
          : path === "/auth/v1/token"
            ? session
            : denyViews
              ? {
                  code: "42501",
                  message: `permission denied for view ${path.slice("/rest/v1/".length)}`,
                }
              : [];
      return new Response(JSON.stringify(body), {
        status: denyViews && path.startsWith("/rest/v1/") ? 401 : 200,
        headers: { "Content-Type": "application/json" },
      });
    };
    const diagnostics = createBrowserAuthDiagnostics(
      origin,
      anonymousKey,
      fetcher,
    );
    const client = recoverTransientBrowserSession(
      diagnostics.observeClient(
        createClient<Database>(origin, anonymousKey, {
          auth: {
            autoRefreshToken: false,
            persistSession: true,
            storage: {
              getItem: (key) => values.get(key) ?? null,
              setItem: (key, value) => {
                values.set(key, value);
              },
              removeItem: (key) => {
                values.delete(key);
              },
            },
          },
          global: { fetch: diagnostics.fetch },
        }),
      ),
      (observation) => {
        diagnostics.observeRecovery(observation);
        if (throwFromObserver) throw new Error(credential);
      },
    );
    Sentry.instrumentSupabaseClient(client);
    expect(
      (
        await client.auth.setSession({
          access_token: token,
          refresh_token: credential,
        })
      ).error,
    ).toBeNull();
    expect((await client.auth.getSession()).data.session).not.toBeNull();
    expect((await client.auth.refreshSession()).error).toBeNull();
    const preservedValues = [...values.entries()];
    values.clear();
    if (restoreSession)
      setTimeout(() => {
        for (const [key, value] of preservedValues) values.set(key, value);
      }, 100);
    expect(Boolean((await client.auth.getSession()).data.session)).toBe(
      restoreSession,
    );
    for (let index = 0; index < 15; index += 1)
      await client.from("vstudent_profile").select("id");
    denyViews = true;
    await Promise.all([
      client.from("vstudent_profile").select("id"),
      client.from("vstudent_ucat_my_access").select("id"),
      client.from("vstudent_operational_sessions").select("id"),
    ]);
    await Sentry.flush(2000);
    expect(events).toHaveLength(3);
    for (const event of events) {
      expect(event.breadcrumbs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            category: "ucat.auth.boundary",
            data: expect.objectContaining({
              response_status: 401,
              client_window: expect.objectContaining({
                prior_refresh: expect.objectContaining({
                  response_status: 200,
                }),
                prior_session: expect.objectContaining({
                  session_present: restoreSession,
                }),
                prior_recovery: expect.objectContaining({
                  phase: "end",
                  outcome: restoreSession ? "restored" : "missing",
                }),
              }),
            }),
          }),
        ]),
      );
      expect(event.contexts).not.toHaveProperty("ucat_auth_boundary");
    }
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain(token);
    expect(serialized).not.toContain("private-fixture-user");
    expectPrivateFieldsAbsent();
  },
);
