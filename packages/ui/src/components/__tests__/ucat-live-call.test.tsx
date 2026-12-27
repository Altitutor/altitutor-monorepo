/** @jest-environment jsdom */
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { DailyParticipant } from "@daily-co/daily-js";
import { UcatLiveCall } from "../ucat-live-call";
import { UcatSessionCall } from "../ucat-session-call";
import { useBoundedRoomAccess } from "../../hooks/use-bounded-room-access";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const listeners = new Map<string, (event?: unknown) => void>();
const mockJoin = jest.fn();
const mockDestroy = jest.fn();
const mockAudio = jest.fn();
const mockVideo = jest.fn();
const mockParticipants = jest.fn<Record<string, DailyParticipant>, []>();
const mockCreate = jest.fn();
const mockCall = { join: mockJoin, destroy: mockDestroy, setLocalAudio: mockAudio, setLocalVideo: mockVideo, participants: mockParticipants, on: jest.fn() };
jest.mock("@daily-co/daily-js", () => ({ __esModule: true, default: { createCallObject: (...args: unknown[]) => mockCreate(...args) } }));

let container: HTMLDivElement;
let root: Root;
const person = (id: string, name: string, local = false) => ({ session_id: id, user_id: id, user_name: name, local, tracks: { audio: { state: "off" }, video: { state: "off" } } }) as unknown as DailyParticipant;
const getTicket = async () => ({ url: "https://fixture.daily.co/session", token: "fixture-token" });
async function settle() { await act(async () => { for (let index = 0; index < 20; index++) await Promise.resolve(); }); }
function button(label: string) { const found = Array.from(container.querySelectorAll("button")).find((item) => (item.getAttribute("aria-label") || item.textContent) === label); if (!found) throw new Error(`Missing ${label}`); return found; }

beforeEach(() => {
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  jest.clearAllMocks(); listeners.clear(); mockCreate.mockReturnValue(mockCall); mockJoin.mockResolvedValue(undefined); mockDestroy.mockResolvedValue(undefined);
  mockCall.on.mockImplementation((event: string, listener: (value?: unknown) => void) => { listeners.set(event, listener); return mockCall; });
  mockParticipants.mockReturnValue({ local: person("local", "Tutor", true), alice: person("alice", "Alice Williams") });
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });

it("DEV-598 opens a group call with camera and microphone off, permits focus, and destroys it on exit", async () => {
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} waiting />)); await settle();
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ startAudioOff: true, startVideoOff: true }));
  expect(mockJoin).toHaveBeenCalledWith(expect.objectContaining({ startAudioOff: true, startVideoOff: true }));
  expect(container.textContent).toContain("Alice Williams");
  expect(button("Turn microphone on").disabled).toBe(false);
  await act(async () => button("Turn microphone on").click());
  expect(mockAudio).toHaveBeenCalledWith(true);
  expect(button("Mute microphone")).toBeTruthy();
  const focus = container.querySelector<HTMLButtonElement>('[aria-label="Focus Alice Williams"]');
  expect(focus).not.toBeNull();
  await act(async () => focus?.click());
  expect(container.querySelector('[data-focused="true"]')?.textContent).toContain("Alice Williams");
  expect(mockJoin).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
  expect(mockDestroy).toHaveBeenCalledTimes(1);
  root = createRoot(container);
});

it("DEV-686 uses the movable interview preview for live pairs without rejoining", async () => {
  mockParticipants.mockReturnValue({ local: person("local", "Tutor", true), alice: person("alice", "Student") });
  const names = new Map([["alice", "Alice Williams"]]);
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} participantNames={names} waiting />));
  await settle();
  expect(container.querySelector('[aria-label="Session call focus"]')).not.toBeNull();

  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} participantNames={names} />));
  const pair = container.querySelector('[aria-label="Interview video"]');
  expect(pair?.textContent).toContain("Alice Williams");
  const preview = button("Move your video preview (bottom right)");
  await act(async () => preview.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })));
  expect(button("Move your video preview (top right)")).toBe(preview);
  const remoteAudio = pair?.querySelector("audio");
  expect(remoteAudio).toBeTruthy();

  await act(async () => button("Switch to side by side").click());
  expect(container.querySelector('[aria-label^="Move your video preview"]')).toBeNull();
  expect(pair?.querySelector("audio")).toBe(remoteAudio);
  await act(async () => button("Switch to picture in picture").click());
  expect(button("Move your video preview (top right)")).toBeTruthy();
  expect(mockJoin).toHaveBeenCalledTimes(1);
  expect(mockDestroy).not.toHaveBeenCalled();
});

it("DEV-686 switches between pair, group and cast stages on the same call", async () => {
  const pair = { local: person("local", "Tutor", true), alice: person("alice", "Alice Williams") };
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} />));
  await settle();
  expect(container.querySelector('[aria-label="Interview video"]')).not.toBeNull();

  mockParticipants.mockReturnValue({ ...pair, bob: person("bob", "Bob Taylor") });
  await act(async () => listeners.get("participant-joined")?.());
  expect(container.querySelector('[aria-label="Session call focus"]')?.textContent).toContain("Bob Taylor");
  mockParticipants.mockReturnValue(pair);
  await act(async () => listeners.get("participant-left")?.());
  expect(container.querySelector('[aria-label="Interview video"]')).not.toBeNull();

  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} cast={<p>Shared question</p>} />));
  expect(container.querySelector('[aria-label="Session call focus"]')?.textContent).toContain("Shared question");
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} />));
  expect(container.querySelector('[aria-label="Interview video"]')).not.toBeNull();
  expect(mockJoin).toHaveBeenCalledTimes(1);
  expect(mockDestroy).not.toHaveBeenCalled();
});

it("DEV-598 lets a student focus the separately supplied tutor cast", async () => {
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} cast={<p>Which conclusion follows?</p>} />)); await settle();
  expect(container.textContent).toContain("Which conclusion follows?");
  expect(container.querySelector('[aria-label="Session call focus"]')).not.toBeNull();
  await act(async () => button("Focus tutor cast").click());
  expect(container.querySelector('[aria-label="Session call focus"]')).not.toBeNull();
  expect(container.querySelector('[data-focused="true"]')?.textContent).toContain("Which conclusion follows?");
  await act(async () => listeners.get("active-speaker-change")?.({ activeSpeaker: { peerId: "alice" } }));
  expect(container.querySelector('[data-focused="true"]')?.textContent).toContain("Which conclusion follows?");
  expect(mockJoin).toHaveBeenCalledTimes(1);
});

it("DEV-598 changes the supplied cast during a block transition without reconnecting", async () => {
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} cast={<p>First question</p>} />)); await settle();
  await act(async () => button("Focus tutor cast").click());
  expect(container.querySelector('[data-focused="true"]')?.textContent).toContain("First question");
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} cast={<p>Next question</p>} />)); await settle();
  expect(container.querySelector('[data-focused="true"]')?.textContent).toContain("Next question");
  expect(mockJoin).toHaveBeenCalledTimes(1);
});

it("DEV-598 updates the call roster without reconnecting when a participant leaves", async () => {
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} />)); await settle();
  expect(container.textContent).toContain("Alice Williams");
  mockParticipants.mockReturnValue({ local: person("local", "Tutor", true) });
  await act(async () => listeners.get("participant-left")?.());
  expect(container.textContent).not.toContain("Alice Williams");
  expect(mockJoin).toHaveBeenCalledTimes(1);
});

it("DEV-598 keeps the camera off and reports a device permission failure", async () => {
  mockVideo.mockRejectedValueOnce(new Error("NotAllowedError"));
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} />)); await settle();
  await act(async () => button("Turn camera on").click());
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not change the camera");
  expect(button("Turn camera on")).toBeTruthy();
});

it("DEV-686 requests both private device permissions from the waiting room without publishing them", async () => {
  const original = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  const stop = jest.fn();
  const getUserMedia = jest.fn(async () => ({ getTracks: () => [{ stop }, { stop }] }));
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true, value: { getUserMedia, enumerateDevices: jest.fn(async () => []) },
  });
  try {
    await act(async () => root.render(<UcatLiveCall getTicket={getTicket} waiting />)); await settle();
    expect(getUserMedia).not.toHaveBeenCalled();
    await act(async () => button("Test audio & video").click()); await settle();
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true, video: true });
    expect(stop).toHaveBeenCalledTimes(2);
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("Your test stays on this device");
    expect(mockAudio).not.toHaveBeenCalled();
    expect(mockVideo).not.toHaveBeenCalled();
    expect(mockJoin).toHaveBeenCalledTimes(1);
    await act(async () => root.render(<UcatLiveCall getTicket={getTicket} />)); await settle();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(mockJoin).toHaveBeenCalledTimes(1);
  } finally {
    if (original) Object.defineProperty(navigator, "mediaDevices", original);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  }
});

it("DEV-686 names authorized participants and gives unlabeled peers distinguishable tiles", async () => {
  mockParticipants.mockReturnValue({
    local: person("local", "Tutor", true),
    alice: person("alice", "Student"),
    peerOne: person("peer-one", "Student"),
    peerTwo: person("peer-two", "Student"),
  });
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket}
    participantNames={new Map([["alice", "Alice Williams"]])} />)); await settle();
  expect(button("Focus Alice Williams")).toBeTruthy();
  expect(button("Focus Student 1")).toBeTruthy();
  expect(button("Focus Student 2")).toBeTruthy();
  expect(container.querySelector('[data-focused="true"]')?.textContent).toContain("Alice Williams");
  await act(async () => button("Switch to grid").click());
  expect(container.querySelector('[aria-label="Session call grid"]')).not.toBeNull();
  expect(mockJoin).toHaveBeenCalledTimes(1);
});

it("DEV-598 does not send a meeting token to a non-Daily host", async () => {
  const invalid = async () => ({ url: "https://classroom.example.org/meeting", token: "fixture-token" });
  await act(async () => root.render(<UcatLiveCall getTicket={invalid} />)); await settle();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not connect to the call");
  expect(mockCreate).not.toHaveBeenCalled();
});

it("DEV-598 keeps wrapper expiry independent of successful nested call-mode checks", async () => {
  jest.useFakeTimers();
  const previousFetch = global.fetch;
  const verifiedAt = Date.now();
  const fetcher = jest.fn(async (_url: RequestInfo | URL, options?: RequestInit) => ({ ok: true, status: 200, json: async () => options?.method === "POST" ? { url: "https://fixture.daily.co/session", token: "fixture-token" } : { online: true } }) as Response);
  global.fetch = fetcher;
  const Room = ({ uncertain }: { uncertain: boolean }) => {
    const withinWindow = useBoundedRoomAccess(uncertain, verifiedAt);
    return withinWindow ? <UcatSessionCall sessionId="50000000-0000-0000-0000-000000000005" roomUncertain={uncertain} cast={<p>Private cast</p>} /> : null;
  };
  try {
    await act(async () => root.render(<Room uncertain={false} />)); await settle();
    expect(container.textContent).toContain("Private cast");
    await act(async () => { jest.advanceTimersByTime(10_000); root.render(<Room uncertain />); }); await settle();
    expect(container.textContent).not.toContain("Private cast");
    expect(container.querySelector('[aria-label="Session call"]')).not.toBeNull();
    await act(async () => jest.advanceTimersByTime(5_000)); await settle();
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(mockJoin).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(15_001)); await settle();
    expect(container.querySelector('[aria-label="Session call"]')).toBeNull();
    expect(mockDestroy).toHaveBeenCalledTimes(1);
  } finally { global.fetch = previousFetch; jest.useRealTimers(); }
});

it("DEV-598 cannot reconnect after a call disconnects during room uncertainty", async () => {
  const previousFetch = global.fetch;
  const fetcher = jest.fn(async (_url: RequestInfo | URL, options?: RequestInit) => ({ ok: true, status: 200, json: async () => options?.method === "POST" ? { url: "https://fixture.daily.co/session", token: "fixture-token" } : { online: true } }) as Response);
  global.fetch = fetcher;
  try {
    await act(async () => root.render(<UcatSessionCall sessionId="50000000-0000-0000-0000-000000000005" />)); await settle();
    await act(async () => root.render(<UcatSessionCall sessionId="50000000-0000-0000-0000-000000000005" roomUncertain />)); await settle();
    await act(async () => listeners.get("left-meeting")?.()); await settle();
    expect(container.textContent).not.toContain("Reconnect");
    expect(fetcher.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
    expect(mockJoin).toHaveBeenCalledTimes(1);
  } finally { global.fetch = previousFetch; }
});

it("DEV-598 clears joined state when the call is unmounted", async () => {
  const onJoinedChange = jest.fn();
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} onJoinedChange={onJoinedChange} />)); await settle();
  expect(onJoinedChange).toHaveBeenCalledWith(true);
  await act(async () => root.unmount());
  expect(onJoinedChange).toHaveBeenLastCalledWith(false);
  root = createRoot(container);
});

it("DEV-598 checks authorization again immediately before joining", async () => {
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} canAdmit={() => false} />)); await settle();
  expect(mockJoin).not.toHaveBeenCalled();
  expect(mockDestroy).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not connect to the call");
});

it("DEV-598 reports a failed ticket without joining a call", async () => {
  const rejected = async () => { throw new Error("Ticket denied"); };
  await act(async () => root.render(<UcatLiveCall getTicket={rejected} />)); await settle();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not connect to the call");
  expect(mockJoin).not.toHaveBeenCalled();
});

it("DEV-598 shows a disconnected call and reconnects with a fresh ticket on request", async () => {
  const getFreshTicket = jest.fn(getTicket);
  mockCreate.mockReturnValueOnce(mockCall).mockReturnValueOnce({ ...mockCall });
  await act(async () => root.render(<UcatLiveCall getTicket={getFreshTicket} />)); await settle();
  let finishAudio: () => void = () => undefined;
  mockAudio.mockImplementationOnce(() => new Promise<void>((resolve) => { finishAudio = resolve; }));
  await act(async () => button("Turn microphone on").click());
  expect(button("Turn microphone on").disabled).toBe(true);
  await act(async () => listeners.get("left-meeting")?.()); await settle();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("The call disconnected");
  expect(container.textContent).not.toContain("Alice Williams");
  expect(mockDestroy).toHaveBeenCalledTimes(1);
  await act(async () => button("Reconnect").click()); await settle();
  expect(getFreshTicket).toHaveBeenCalledTimes(2);
  expect(mockJoin).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain("Alice Williams");
  expect(button("Turn microphone on").disabled).toBe(false);
  await act(async () => finishAudio());
  expect(button("Turn microphone on")).toBeTruthy();
});

it("DEV-598 denies reconnect after roster access is removed", async () => {
  let assigned = true;
  const ticket = async () => {
    if (!assigned) throw new Error("Not assigned to this session");
    return getTicket();
  };
  await act(async () => root.render(<UcatLiveCall getTicket={ticket} />)); await settle();
  expect(container.textContent).toContain("Alice Williams");
  assigned = false;
  await act(async () => listeners.get("left-meeting")?.()); await settle();
  await act(async () => button("Reconnect").click()); await settle();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not connect to the call");
  expect(container.textContent).not.toContain("Alice Williams");
  expect(mockJoin).toHaveBeenCalledTimes(1);
});

it("DEV-598 preserves a mounted call through a transient mode failure without stale cast or readmission", async () => {
  jest.useFakeTimers();
  const previousFetch = global.fetch;
  const mode = { ok: true, status: 200, json: async () => ({ online: true }) };
  const ticket = { ok: true, status: 200, json: async () => ({ url: "https://fixture.daily.co/session", token: "fixture-token" }) };
  const fetcher = jest.fn().mockResolvedValueOnce(mode).mockResolvedValueOnce(ticket).mockResolvedValueOnce({ ok: false, status: 503 }).mockResolvedValueOnce({ ok: false, status: 403 });
  global.fetch = fetcher;
  try {
    await act(async () => root.render(<UcatSessionCall sessionId="50000000-0000-0000-0000-000000000005" cast={<p>Private cast</p>} />)); await settle();
    expect(container.textContent).toContain("Alice Williams");
    expect(container.textContent).toContain("Private cast");
    await act(async () => jest.advanceTimersByTime(15_000)); await settle();
    expect(container.textContent).toContain("Alice Williams");
    expect(container.textContent).not.toContain("Private cast");
    expect(mockDestroy).not.toHaveBeenCalled();
    expect(mockJoin).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(15_000)); await settle();
    expect(container.textContent).not.toContain("Alice Williams");
    expect(mockDestroy).toHaveBeenCalledTimes(1);
    expect(mockJoin).toHaveBeenCalledTimes(1);
  } finally { global.fetch = previousFetch; jest.useRealTimers(); }
});

it("DEV-598 cannot reconnect a call that disconnects while authorization is stale", async () => {
  jest.useFakeTimers();
  const previousFetch = global.fetch;
  const fetcher = jest.fn().mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ online: true }) }).mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ url: "https://fixture.daily.co/session", token: "fixture-token" }) }).mockResolvedValueOnce({ ok: false, status: 503 });
  global.fetch = fetcher;
  try {
    await act(async () => root.render(<UcatSessionCall sessionId="50000000-0000-0000-0000-000000000005" />)); await settle();
    await act(async () => jest.advanceTimersByTime(15_000)); await settle();
    await act(async () => listeners.get("left-meeting")?.()); await settle();
    expect(container.textContent).not.toContain("Reconnect");
    expect(container.querySelector('[aria-label="Session call"]')).toBeNull();
    expect(mockJoin).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(3);
  } finally { global.fetch = previousFetch; jest.useRealTimers(); }
});

it("DEV-598 does not rejoin a call after in-person mode becomes unavailable", async () => {
  jest.useFakeTimers();
  const previousFetch = global.fetch;
  const fetcher = jest.fn().mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ online: true }) }).mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ url: "https://fixture.daily.co/session", token: "fixture-token" }) }).mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ online: false }) }).mockResolvedValueOnce({ ok: false, status: 503 });
  global.fetch = fetcher;
  try {
    await act(async () => root.render(<UcatSessionCall sessionId="50000000-0000-0000-0000-000000000005" />)); await settle();
    await act(async () => jest.advanceTimersByTime(15_000)); await settle();
    expect(container.querySelector('[aria-label="Session call"]')).toBeNull();
    await act(async () => jest.advanceTimersByTime(15_000)); await settle();
    expect(container.querySelector('[aria-label="Session call"]')).toBeNull();
    expect(mockJoin).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(4);
  } finally { global.fetch = previousFetch; jest.useRealTimers(); }
});

it("DEV-598 refuses a replacement call if the previous call cannot be destroyed", async () => {
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} />)); await settle();
  mockDestroy.mockRejectedValueOnce(new Error("Call teardown failed"));
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => root.render(<UcatLiveCall getTicket={getTicket} />)); await settle();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not connect to the call");
  expect(mockCreate).toHaveBeenCalledTimes(1);
});
