/** @jest-environment jsdom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StudentLiveSession } from "../student-live-session";

const mockPush = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("next/link", () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@altitutor/ui", () => ({ UcatSessionCall: ({ sessionId }: { sessionId: string }) => <div>Call for {sessionId}<button>Reconnect</button></div> }));
jest.mock("@/components/ui/button", () => ({ Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} /> }));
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
