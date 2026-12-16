/** @jest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { UcatSessionCall } from "../ucat-session-call";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const mockConnect = jest.fn();
jest.mock("../ucat-live-call", () => ({ UcatLiveCall: (props: { getTicket: (signal: AbortSignal) => Promise<unknown> }) => {
  const React = jest.requireActual<typeof import("react")>("react");
  React.useEffect(() => { const controller = new AbortController(); void props.getTicket(controller.signal).then(mockConnect); return () => controller.abort(); }, [props.getTicket]);
  return <div>Session call connected</div>;
} }));
const mockFetch = jest.fn();
const originalFetch = global.fetch;
let root: Root;
let container: HTMLDivElement;
const sessionId = "50000000-0000-0000-0000-000000000005";
const endpoint = `/api/ucat/live-sessions/${sessionId}/call`;
const reply = (value: unknown) => ({ ok: true, json: async () => value });
async function settle() { await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); }); }
beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); global.fetch = mockFetch; container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); global.fetch = originalFetch; jest.useRealTimers(); });

it("DEV-598 does not join a call for an in-person session", async () => {
  mockFetch.mockResolvedValue(reply({ online: false }));
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} />)); await settle();
  expect(container.textContent).not.toContain("Session call connected");
  expect(mockFetch).toHaveBeenCalledTimes(1);
  expect(mockFetch).toHaveBeenCalledWith(endpoint, expect.objectContaining({ cache: "no-store" }));
});

it("DEV-598 obtains a call ticket only after the session is confirmed online", async () => {
  mockFetch.mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fixture-token" }));
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} />)); await settle();
  expect(container.textContent).toContain("Session call connected");
  expect(mockFetch).toHaveBeenNthCalledWith(2, endpoint, expect.objectContaining({ method: "POST", cache: "no-store" }));
  expect(mockConnect).toHaveBeenCalledWith({ url: "https://fixture.daily.co/workshop", token: "fixture-token" });
});

it("DEV-598 removes the call if the mode check can no longer authorize the participant", async () => {
  mockFetch.mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fixture-token" })).mockResolvedValueOnce({ ok: false });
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
  expect(container.textContent).not.toContain("Session call connected");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not check the session call");
});

it("DEV-598 retries after a stalled mode check even if the request ignores cancellation", async () => {
  mockFetch.mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fixture-token" })).mockImplementationOnce(() => new Promise(() => undefined)).mockResolvedValueOnce(reply({ online: true })).mockResolvedValueOnce(reply({ url: "https://fixture.daily.co/workshop", token: "fresh-fixture-token" }));
  await act(async () => root.render(<UcatSessionCall sessionId={sessionId} />)); await settle();
  await act(async () => jest.advanceTimersByTime(25_000)); await settle();
  expect(container.textContent).not.toContain("Session call connected");
  await act(async () => jest.advanceTimersByTime(5_000)); await settle();
  expect(container.textContent).toContain("Session call connected");
  expect(mockConnect).toHaveBeenLastCalledWith({ url: "https://fixture.daily.co/workshop", token: "fresh-fixture-token" });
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
