import React, { type PropsWithChildren } from "react";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fetchActiveExamAttempt } from "@/features/exam-attempts/api/exam-attempts-api";
import type { ActiveExamAttempt } from "@/lib/ucat/exam-attempt/types";
import { ActiveExamAttemptProvider, useActiveExamAttempt } from "@/features/exam-attempts/context/active-exam-attempt-context";

jest.mock("@/features/exam-attempts/api/exam-attempts-api", () => ({
  fetchActiveExamAttempt: jest.fn(),
}));

const mockFetchActiveExamAttempt = jest.mocked(fetchActiveExamAttempt);

Object.assign(globalThis, { React });

describe("ActiveExamAttemptProvider", () => {
  afterEach(() => {
    focusManager.setFocused(undefined);
  });

  it("does not repeat the active-attempt request whenever the window regains focus", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    mockFetchActiveExamAttempt.mockResolvedValue(null);

    render(
      <QueryClientProvider client={client}>
        <ActiveExamAttemptProvider>
          <div>child</div>
        </ActiveExamAttemptProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => expect(mockFetchActiveExamAttempt).toHaveBeenCalledTimes(1));

    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    expect(mockFetchActiveExamAttempt).toHaveBeenCalledTimes(1);
  });
});

const practiceAttempt = {
  kind: "practice",
  attemptId: "finished",
  resourceId: "finished",
  label: "Practice",
  resumeHref: "/exam",
  resultsHref: "/progress/practice-sessions/finished",
  currentSegmentEndsAt: null,
  engineSnapshot: { phase: "question" },
  mockAttemptId: null,
  setAttemptIdsBySetId: {},
  practiceSessionId: "finished",
  wasTimed: false,
} as ActiveExamAttempt;

it("retires a matching practice and ignores its delayed read without displacing a newer attempt", async () => {
  mockFetchActiveExamAttempt.mockReset();
  let resolveOldRead!: (attempt: ActiveExamAttempt) => void;
  const oldRead = new Promise<ActiveExamAttempt>((resolve) => { resolveOldRead = resolve; });
  mockFetchActiveExamAttempt.mockResolvedValueOnce(practiceAttempt).mockReturnValueOnce(oldRead);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>
      <ActiveExamAttemptProvider>{children}</ActiveExamAttemptProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(useActiveExamAttempt, { wrapper });
  await waitFor(() => expect(result.current.active?.attemptId).toBe("finished"));

  let refresh!: Promise<void>;
  act(() => { refresh = result.current.refresh(); });
  await waitFor(() => expect(mockFetchActiveExamAttempt).toHaveBeenCalledTimes(2));
  act(() => result.current.retirePracticeAttempt("finished"));
  expect(result.current.active).toBeNull();

  const newer = { ...practiceAttempt, attemptId: "newer", resourceId: "newer", practiceSessionId: "newer" };
  act(() => {
    result.current.setLocal(newer);
    result.current.retirePracticeAttempt("finished");
  });
  expect(result.current.active).toEqual(newer);
  await act(async () => {
    resolveOldRead(practiceAttempt);
    await refresh;
  });
  expect(result.current.active).toEqual(newer);
});
