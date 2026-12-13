import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  ActiveExamAttemptProvider,
  useActiveExamAttempt,
} from "../../context/active-exam-attempt-context";
import { useExamAttemptLaunchPreflight } from "../use-exam-attempt-launch-preflight";
import { useExamAttemptLaunchGate } from "../use-exam-attempt-launch-gate";
import type { ActiveExamAttempt } from "@/lib/ucat/exam-attempt/types";

jest.mock("next/navigation", () => ({ usePathname: () => "/sets/new-set" }));
const attempt = {
  kind: "practice",
  attemptId: "practice-1",
  resourceId: "practice-1",
  label: "Practice",
  resumeHref: "/exam",
  engineSnapshot: { phase: "question" },
} as ActiveExamAttempt;
let active: ActiveExamAttempt | null;
let discarded: boolean;
let pendingDiscard: Promise<void> | undefined;
const originalFetch = global.fetch;
beforeEach(() => {
  active = attempt;
  discarded = true;
  pendingDiscard = undefined;
  global.fetch = jest.fn(async (url) => {
    if (String(url).endsWith("/discard")) {
      await pendingDiscard;
      if (discarded) active = null;
      return { ok: true, json: async () => ({ discarded }) } as Response;
    }
    return { ok: true, json: async () => ({ active }) } as Response;
  });
});
afterEach(() => {
  global.fetch = originalFetch;
});
function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <ActiveExamAttemptProvider>{children}</ActiveExamAttemptProvider>
      </QueryClientProvider>
    );
  };
}
function preflight() {
  const onLaunch = jest.fn();
  const view = renderHook(
    () => ({
      ...useExamAttemptLaunchPreflight({
        kind: "set",
        resourceId: "new-set",
        studyPlanTaskId: "new-task",
        onLaunch,
      }),
      active: useActiveExamAttempt().active,
    }),
    { wrapper: wrapper() },
  );
  return { ...view, onLaunch };
}
it("launches the same set without a conflict", async () => {
  active = {
    ...attempt,
    kind: "set",
    resourceId: "new-set",
    studyPlanTaskId: "new-task",
  };
  const view = preflight();
  await waitFor(() => expect(view.result.current.active).not.toBeNull());
  act(() => view.result.current.requestLaunch());
  expect(view.onLaunch).toHaveBeenCalledTimes(1);
  expect(view.result.current.conflictActive).toBeNull();
});
it("retains prescription identity for the same set", async () => {
  active = {
    ...attempt,
    kind: "set",
    resourceId: "new-set",
    studyPlanTaskId: "old-task",
  };
  const view = preflight();
  await waitFor(() => expect(view.result.current.active).not.toBeNull());
  act(() => view.result.current.requestLaunch());
  expect(view.result.current.conflictActive?.attemptId).toBe("practice-1");
  expect(view.onLaunch).not.toHaveBeenCalled();
});
it("presents conflict before navigation and launches only after confirmed discard", async () => {
  const view = preflight();
  await waitFor(() => expect(view.result.current.active).not.toBeNull());
  act(() => view.result.current.requestLaunch());
  expect(view.onLaunch).not.toHaveBeenCalled();
  await act(async () => {
    await view.result.current.discardConflictAndLaunch();
  });
  expect(view.onLaunch).toHaveBeenCalledTimes(1);
  expect(view.result.current.conflictActive).toBeNull();
});
it("preserves the conflict and exposes an inline error until retry succeeds", async () => {
  discarded = false;
  const view = preflight();
  await waitFor(() => expect(view.result.current.active).not.toBeNull());
  act(() => view.result.current.requestLaunch());
  await act(async () => {
    await view.result.current.discardConflictAndLaunch();
  });
  expect(view.result.current.conflictActive?.attemptId).toBe("practice-1");
  expect(view.result.current.discardError).toMatch(/couldn't discard/);
  expect(view.onLaunch).not.toHaveBeenCalled();
  discarded = true;
  await act(async () => {
    await view.result.current.discardConflictAndLaunch();
  });
  expect(view.onLaunch).toHaveBeenCalledTimes(1);
});
it("keeps the gate blocked and confirmation present through a deferred duplicate action", async () => {
  let resolve!: () => void;
  pendingDiscard = new Promise<void>((done) => {
    resolve = done;
  });
  const { result } = renderHook(
    () => useExamAttemptLaunchGate("mock", "mock-new"),
    { wrapper: wrapper() },
  );
  await waitFor(() => expect(result.current.conflictActive).not.toBeNull());
  let first!: Promise<void>;
  let second!: Promise<void>;
  act(() => {
    first = result.current.discardConflictAndContinue();
    second = result.current.discardConflictAndContinue();
  });
  expect(result.current.launchAllowed).toBe(false);
  expect(result.current.conflictActive).not.toBeNull();
  await act(async () => {
    resolve();
    await Promise.all([first, second]);
  });
  await waitFor(() => expect(result.current.launchAllowed).toBe(true));
  expect(
    jest
      .mocked(global.fetch)
      .mock.calls.filter(([url]) => String(url).endsWith("/discard")),
  ).toHaveLength(1);
});
it("does not let a finished results notice block a new launch", async () => {
  active = {
    ...attempt,
    kind: "mock",
    engineSnapshot: { ...attempt.engineSnapshot, phase: "mockScore" },
  };
  const { result } = renderHook(
    () => useExamAttemptLaunchGate("set", "new-set"),
    { wrapper: wrapper() },
  );
  await waitFor(() => expect(result.current.launchAllowed).toBe(true));
  expect(result.current.conflictActive).toBeNull();
});
