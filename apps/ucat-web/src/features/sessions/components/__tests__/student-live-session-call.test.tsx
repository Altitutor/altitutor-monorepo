/** @jest-environment jsdom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StudentLiveSession } from "../student-live-session";

const mockPush = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("next/link", () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@altitutor/ui", () => ({ useBoundedRoomAccess: jest.requireActual<typeof import("@altitutor/ui")>("@altitutor/ui").useBoundedRoomAccess, UcatSessionCall: ({ sessionId, roomUncertain }: { sessionId: string; roomUncertain?: boolean }) => <div>Call for {sessionId}{roomUncertain ? <span>Uncertain</span> : <button>Reconnect</button>}</div> }));
jest.mock("@/components/ui/button", () => ({ Button: ({ asChild: _asChild, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean }) => <button {...props} /> }));
jest.mock("../student-live-set", () => ({ StudentLiveSet: () => <div>Set</div> }));
jest.mock("../student-live-trainer", () => ({ StudentLiveTrainer: () => <div>Trainer</div> }));
jest.mock("../student-session-set-review", () => ({ StudentSessionSetReview: () => <div>Review</div> }));

const sessionId = "50000000-0000-0000-0000-000000000005";
const state = { started_at: null, ended_at: null, active_block_id: null, current_attempt: null, revision: 0, blocks: [] };
const originalFetch = global.fetch;
const response = (body: unknown) => ({ ok: true, json: async () => body }) as Response;
function setup(initialState?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  if (initialState) client.setQueryData(["ucat", "live-session", sessionId], initialState);
  render(<QueryClientProvider client={client}><StudentLiveSession sessionId={sessionId} /></QueryClientProvider>);
  return client;
}
afterEach(() => { global.fetch = originalFetch; mockPush.mockClear(); });

it("DEV-598 keeps the student call in the waiting room and live session", async () => {
  let currentState = { ...state, started_at: null as string | null };
  global.fetch = jest.fn(async (url) => response(String(url).endsWith("/state") ? currentState : {}));
  const client = setup();
  await screen.findByText(`Call for ${sessionId}`);
  expect(screen.getByText("Waiting room")).toBeTruthy();
  currentState = { ...currentState, started_at: "2026-12-18T09:00:00Z" };
  await act(async () => client.invalidateQueries({ queryKey: ["ucat", "live-session", sessionId] }));
  await screen.findByText("Current block");
  expect(screen.getByText(`Call for ${sessionId}`)).toBeTruthy();
});

it("DEV-598 hides call rejoin after the student is removed from the roster", async () => {
  let assigned = true;
  global.fetch = jest.fn(async (url) => {
    if (String(url).endsWith("/join") && !assigned) return { ok: false, status: 403 } as Response;
    return response(String(url).endsWith("/state") ? state : {});
  });
  const client = setup();
  await screen.findByText(`Call for ${sessionId}`);
  expect(screen.getByRole("button", { name: "Reconnect" })).toBeTruthy();
  assigned = false;
  await act(async () => client.invalidateQueries({ queryKey: ["ucat", "live-session", sessionId] }));
  expect((await screen.findByRole("alert")).textContent).toContain("not currently assigned");
  expect(screen.queryByText(`Call for ${sessionId}`)).toBeNull();
  expect(screen.queryByRole("button", { name: /rejoin|reconnect/i })).toBeNull();
});

it.each([["join", 401], ["join", 409], ["state", 401], ["state", 403], ["state", 409]] as const)("DEV-598 immediately removes the student call on %s denial %i", async (action, status) => {
  let denied = false;
  global.fetch = jest.fn(async (url) => denied && String(url).endsWith(`/${action}`) ? { ok: false, status } as Response : response(String(url).endsWith("/state") ? state : {}));
  const client = setup();
  await screen.findByText(`Call for ${sessionId}`);
  denied = true;
  await act(async () => client.invalidateQueries({ queryKey: ["ucat", "live-session", sessionId] }));
  await waitFor(() => expect(screen.queryByText(`Call for ${sessionId}`)).toBeNull());
});

it.each(["join", "state"] as const)("DEV-598 preserves and recovers the same student call after a transient %s failure", async (failure) => {
  let unavailable = false;
  global.fetch = jest.fn(async (url) => {
    if (unavailable && String(url).endsWith(`/${failure}`)) return { ok: false, status: 503 } as Response;
    return response(String(url).endsWith("/state") ? state : {});
  });
  const client = setup();
  const call = await screen.findByText(`Call for ${sessionId}`);
  unavailable = true;
  await act(async () => client.invalidateQueries({ queryKey: ["ucat", "live-session", sessionId] }));
  await screen.findByText("Uncertain");
  expect(screen.getByText(`Call for ${sessionId}`)).toBe(call);
  expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
  unavailable = false;
  await act(async () => client.invalidateQueries({ queryKey: ["ucat", "live-session", sessionId] }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Reconnect" })).toBeTruthy());
  expect(screen.getByText(`Call for ${sessionId}`)).toBe(call);
});

it("DEV-598 expires a student call after a transient room failure", async () => {
  let unavailable = false;
  global.fetch = jest.fn(async (url) => unavailable && String(url).endsWith("/join") ? { ok: false, status: 503 } as Response : response(String(url).endsWith("/state") ? state : {}));
  const client = setup();
  await screen.findByText(`Call for ${sessionId}`);
  unavailable = true;
  await act(async () => client.invalidateQueries({ queryKey: ["ucat", "live-session", sessionId] }));
  await screen.findByText("Uncertain");
  jest.useFakeTimers();
  await act(async () => { jest.setSystemTime(Date.now() + 30_001); document.dispatchEvent(new Event("visibilitychange")); });
  expect(screen.queryByText(`Call for ${sessionId}`)).toBeNull();
  jest.useRealTimers();
});

it("DEV-598 does not extend a student join deadline when a nested state response arrives late", async () => {
  jest.useFakeTimers();
  let delayState = false;
  let blockJoin = false;
  let finishState: (value: Response) => void = () => undefined;
  const pendingState = new Promise<Response>((resolve) => { finishState = resolve; });
  global.fetch = jest.fn(async (url) => blockJoin && String(url).endsWith("/join") ? new Promise<Response>(() => undefined) : delayState && String(url).endsWith("/state") ? pendingState : response(String(url).endsWith("/state") ? state : {}));
  try {
    const client = setup();
    await screen.findByText(`Call for ${sessionId}`);
    delayState = true;
    await act(async () => { void client.invalidateQueries({ queryKey: ["ucat", "live-session", sessionId] }); for (let i = 0; i < 10; i++) await Promise.resolve(); });
    await act(async () => jest.advanceTimersByTime(25_000));
    await act(async () => { blockJoin = true; finishState(response(state)); for (let i = 0; i < 10; i++) await Promise.resolve(); jest.advanceTimersByTime(0); });
    expect(screen.getByText(`Call for ${sessionId}`)).toBeTruthy();
    await act(async () => jest.advanceTimersByTime(5_001));
    expect(screen.queryByText(`Call for ${sessionId}`)).toBeNull();
  } finally { jest.useRealTimers(); }
});

it("DEV-598 expires a student call if the next heartbeat never completes", async () => {
  let hanging = false;
  global.fetch = jest.fn(async (url) => hanging && String(url).endsWith("/join") ? new Promise<Response>(() => undefined) : response(String(url).endsWith("/state") ? state : {}));
  const client = setup();
  await screen.findByText(`Call for ${sessionId}`);
  hanging = true;
  void act(() => { void client.invalidateQueries({ queryKey: ["ucat", "live-session", sessionId] }); });
  jest.useFakeTimers();
  await act(async () => { jest.setSystemTime(Date.now() + 30_001); document.dispatchEvent(new Event("visibilitychange")); });
  expect(screen.queryByText(`Call for ${sessionId}`)).toBeNull();
  jest.useRealTimers();
});

it("DEV-598 removes the student call before Exit completes", async () => {
  global.fetch = jest.fn(async (url) => {
    if (String(url).endsWith("/leave")) return new Promise<Response>(() => undefined);
    return response(String(url).endsWith("/state") ? state : {});
  });
  setup();
  await screen.findByText(`Call for ${sessionId}`);
  fireEvent.click(screen.getByRole("button", { name: "Exit" }));
  expect(screen.queryByText(`Call for ${sessionId}`)).toBeNull();
});

it("DEV-598 waits for an in-flight presence refresh before leaving", async () => {
  let finishRefresh: (value: Response) => void = () => undefined;
  const pendingRefresh = new Promise<Response>((resolve) => { finishRefresh = resolve; });
  let joins = 0;
  const fetcher = jest.fn(async (url) => {
    if (String(url).endsWith("/join") && ++joins === 2) return pendingRefresh;
    return response(String(url).endsWith("/state") ? state : {});
  });
  global.fetch = fetcher;
  const client = setup();
  await screen.findByText(`Call for ${sessionId}`);
  void act(() => { void client.invalidateQueries({ queryKey: ["ucat", "live-session", sessionId] }); });
  await waitFor(() => expect(joins).toBe(2));
  fireEvent.click(screen.getByRole("button", { name: "Exit" }));
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/leave"))).toBe(false);
  await act(async () => finishRefresh(response({})));
  await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/leave"))).toBe(true));
});

it("DEV-598 does not mount the student call in ended-session review", async () => {
  global.fetch = jest.fn(async (url) => response(String(url).endsWith("/state") ? { ...state, ended_at: "2026-12-18T10:30:00Z" } : String(url).endsWith("/review") ? [] : {}));
  setup();
  await screen.findByText("Session review");
  expect(screen.queryByText(`Call for ${sessionId}`)).toBeNull();
});

it("DEV-598 waits for a fresh join before mounting the call or saved work on Rejoin", async () => {
  const activeState = { ...state, started_at: "2026-12-18T09:00:00Z", active_block_id: "block", blocks: [{ id: "block", position: 0, resource_kind: "stem", resource_id: "stem", visited_at: null }] };
  let finishJoin: (value: Response) => void = () => undefined;
  const pendingJoin = new Promise<Response>((resolve) => { finishJoin = resolve; });
  global.fetch = jest.fn(async (url) => String(url).endsWith("/join") ? pendingJoin : response(activeState));
  setup(activeState);
  expect(screen.queryByText(`Call for ${sessionId}`)).toBeNull();
  expect(screen.queryByText("Set")).toBeNull();
  await act(async () => finishJoin(response({})));
  await waitFor(() => expect(screen.getByText(`Call for ${sessionId}`)).toBeTruthy());
  expect(screen.getByText("Set")).toBeTruthy();
});
