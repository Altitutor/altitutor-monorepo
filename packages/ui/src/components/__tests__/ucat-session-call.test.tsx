/** @jest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { UcatSessionCall } from "../ucat-session-call";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mockConnect = jest.fn();
jest.mock("../ucat-live-call", () => ({ UcatLiveCall: (props: { getTicket: (signal: AbortSignal) => Promise<unknown>; onJoinedChange: (joined: boolean) => void; allowAdmission: boolean; cast?: React.ReactNode }) => {
  const React = jest.requireActual<typeof import("react")>("react");
  React.useEffect(() => { const controller = new AbortController(); void props.getTicket(controller.signal).then((ticket) => { mockConnect(ticket); props.onJoinedChange(true); }).catch(() => undefined); return () => controller.abort(); }, [props.getTicket, props.onJoinedChange]);
  return <div>Session call connected{props.allowAdmission ? <span>Admission enabled</span> : null}{props.cast}</div>;
} }));
const mockFetch = jest.fn();
const originalFetch = global.fetch;
let root: Root;
let container: HTMLDivElement;
const sessionId = "50000000-0000-0000-0000-000000000005";
const endpoint = `/api/ucat/live-sessions/${sessionId}/call`;
const reply = (value: unknown) => ({ ok: true, json: async () => value });
async function settle() { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); }); }
beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); mockFetch.mockReset(); global.fetch = mockFetch; container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); global.fetch = originalFetch; jest.useRealTimers(); });

it("DEV-598 does not join a call for an in-person session", async () => {
  mockFetch.mockResolvedValue(reply({ online: false }));
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} />)); await settle();
  expect(container.textContent).not.toContain("Session call connected");
  expect(mockFetch).toHaveBeenCalledTimes(1);
  expect(mockFetch).toHaveBeenCalledWith(endpoint, expect.objectContaining({ cache: "no-store" }));
});

it("DEV-598 does not admit an initially unverified participant", async () => {
  mockFetch.mockResolvedValueOnce({ ok: false, status: 503 });
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} />)); await settle();
  expect(container.textContent).not.toContain("Session call connected");
  expect(mockFetch).toHaveBeenCalledTimes(1);
});

it("DEV-598 obtains a call ticket only after the session is confirmed online", async () => {
  mockFetch.mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fixture-token" }));
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} />)); await settle();
  expect(container.textContent).toContain("Session call connected");
  expect(mockFetch).toHaveBeenNthCalledWith(2, endpoint, expect.objectContaining({ method: "POST", cache: "no-store" }));
  expect(mockConnect).toHaveBeenCalledWith({ url: "https://fixture.daily.co/workshop", token: "fixture-token" });
});

it("DEV-598 keeps an authorized call mounted through a temporary mode failure", async () => {
  mockFetch.mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fixture-token" })).mockResolvedValueOnce({ ok: false, status: 503 });
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} cast={<span>Private cast</span>} />)); await settle();
  expect(container.textContent).toContain("Session call connected");
  expect(container.textContent).toContain("Private cast");
  await act(async () => jest.advanceTimersByTime(15_000)); await settle();
  expect(container.textContent).toContain("Session call connected");
  expect(mockConnect).toHaveBeenCalledTimes(1);
  expect(container.textContent).not.toContain("Admission enabled");
  expect(container.textContent).not.toContain("Private cast");
});

it("DEV-598 expires authorization when a suspended tab returns after the window", async () => {
  mockFetch.mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fixture-token" }));
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} cast={<span>Private cast</span>} />)); await settle();
  jest.setSystemTime(Date.now() + 30_001);
  await act(async () => document.dispatchEvent(new Event("visibilitychange"))); await settle();
  expect(container.textContent).not.toContain("Session call connected");
  expect(container.textContent).not.toContain("Private cast");
});

it("DEV-598 blocks a pending admission if the mode check becomes unavailable", async () => {
  let resolveTicket: (value: unknown) => void = () => undefined;
  mockFetch.mockResolvedValueOnce(reply({ online: true })).mockImplementationOnce(() => new Promise((resolve) => { resolveTicket = resolve; })).mockResolvedValueOnce({ ok: false, status: 503 });
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} />)); await settle();
  await act(async () => jest.advanceTimersByTime(15_000)); await settle();
  expect(container.textContent).not.toContain("Session call connected");
  await act(async () => resolveTicket(reply({ url: "https://fixture.daily.co/workshop", token: "fixture-token" }))); await settle();
  expect(mockConnect).not.toHaveBeenCalled();
});

it("DEV-598 removes the call if the mode check explicitly denies the participant", async () => {
  mockFetch.mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fixture-token" })).mockResolvedValueOnce({ ok: false, status: 403 });
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} />)); await settle();
  expect(container.textContent).toContain("Session call connected");
  await act(async () => jest.advanceTimersByTime(15_000)); await settle();
  expect(container.textContent).not.toContain("Session call connected");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not check the session call");
});

it("DEV-598 removes the call if a mode check stalls", async () => {
  mockFetch.mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fixture-token" })).mockImplementationOnce((_url: string, options: { signal: AbortSignal }) => new Promise((_resolve, reject) => { options.signal.addEventListener("abort", () => reject(new Error("Request timed out"))); }));
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} />)); await settle();
  expect(container.textContent).toContain("Session call connected");
  await act(async () => jest.advanceTimersByTime(15_000)); await settle();
  await act(async () => jest.advanceTimersByTime(10_000)); await settle();
  expect(container.textContent).toContain("Session call connected");
  await act(async () => jest.advanceTimersByTime(5_000)); await settle();
  expect(container.textContent).not.toContain("Session call connected");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not check the session call");
});

it("DEV-598 retries after a stalled mode check even if the request ignores cancellation", async () => {
  mockFetch.mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fixture-token" })).mockImplementationOnce(() => new Promise(() => undefined)).mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fresh-fixture-token" }));
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} />)); await settle();
  await act(async () => jest.advanceTimersByTime(25_000)); await settle();
  expect(container.textContent).toContain("Session call connected");
  await act(async () => jest.advanceTimersByTime(5_000)); await settle();
  expect(container.textContent).toContain("Session call connected");
  expect(mockConnect).toHaveBeenCalledTimes(1);
});

it("DEV-598 checks the new session before opening its call", async () => {
  const nextSession = "50000000-0000-0000-0000-000000000006";
  let resolveMode: (value: unknown) => void = () => undefined;
  mockFetch.mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fixture-token" })).mockImplementationOnce(() => new Promise((resolve) => { resolveMode = resolve; }));
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} />)); await settle();
  expect(container.textContent).toContain("Session call connected");
  await act(async () => root.render(<UcatSessionCall sessionId={nextSession} />)); await settle();
  expect(container.textContent).not.toContain("Session call connected");
  expect(mockFetch).toHaveBeenCalledTimes(3);
  await act(async () => resolveMode(reply({ online: false }))); await settle();
  expect(container.textContent).not.toContain("Session call connected");
  expect(mockFetch).toHaveBeenCalledTimes(3);
});

it("DEV-598 removes the call when online access is disabled", async () => {
  mockFetch.mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fixture-token" })).mockResolvedValueOnce(reply({ online: false }));
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} />)); await settle();
  expect(container.textContent).toContain("Session call connected");
  await act(async () => jest.advanceTimersByTime(15_000)); await settle();
  expect(container.textContent).not.toContain("Session call connected");
});
