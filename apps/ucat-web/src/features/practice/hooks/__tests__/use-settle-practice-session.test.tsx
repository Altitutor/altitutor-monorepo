import React, { type PropsWithChildren } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useSettlePracticeSession } from "../use-settle-practice-session";

const mockRetire = jest.fn();
let mockAccount = "account-one";
let mockCookieAccount = "account-one";

jest.mock("@/features/auth/hooks/use-auth", () => ({
  useAuth: () => ({ user: { id: mockAccount }, isLoading: false }),
}));
jest.mock("@/features/exam-attempts/context/active-exam-attempt-context", () => ({
  useActiveExamAttempt: () => ({ retirePracticeAttempt: mockRetire }),
}));
jest.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => ({
    auth: { getSession: async () => ({ data: { session: { user: { id: mockCookieAccount } } } }) },
  }),
}));
jest.mock("@/features/progress/hooks/use-practice-attempt-detail", () => ({
  fetchPracticeAttemptDetail: jest.fn(),
  practiceAttemptDetailQueryKey: (id: string) => ["ucat", "progress", "practice-attempt", id],
}));

const summaryKey = ["ucat", "progress", "summary"] as const;
const detailKey = ["ucat", "progress", "practice-attempt", "finished"] as const;
const otherDetail = ["ucat", "progress", "practice-attempt", "other"] as const;
const activityKey = ["ucat", "activity"] as const;

function setup() {
  const client = new QueryClient();
  client.setQueryData(summaryKey, { count: 1 });
  client.setQueryData(detailKey, { completedAt: null });
  client.setQueryData(otherDetail, { completedAt: "earlier" });
  client.setQueryData(activityKey, []);
  const prefetch = jest.spyOn(client, "prefetchQuery").mockResolvedValue();
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { ...renderHook(() => useSettlePracticeSession(), { wrapper }), client, prefetch };
}

beforeEach(() => {
  mockRetire.mockClear();
  mockAccount = "account-one";
  mockCookieAccount = "account-one";
});

it("refreshes practice and Progress views without invalidating another result", async () => {
  const { result, client, prefetch } = setup();

  await act(async () => expect(await result.current("finished", "completed")).toBe(true));

  expect(mockRetire).toHaveBeenCalledWith("finished");
  expect(client.getQueryState(summaryKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(activityKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(detailKey)?.isInvalidated).toBe(true);
  expect(client.getQueryState(otherDetail)?.isInvalidated).toBe(false);
  expect(prefetch).toHaveBeenCalledWith(expect.objectContaining({ queryKey: detailKey }));
});

it.each(["cookie", "render"] as const)("ignores a late settlement after an alternate %s account becomes active", async (boundary) => {
  const { result, rerender, client, prefetch } = setup();
  const fromOriginalAccount = result.current;
  if (boundary === "cookie") mockCookieAccount = "account-two";
  else {
    mockAccount = "account-two";
    rerender();
  }

  await act(async () => expect(await fromOriginalAccount("finished", "ended")).toBe(false));

  expect(mockRetire).not.toHaveBeenCalled();
  expect(client.getQueryState(summaryKey)?.isInvalidated).toBe(false);
  expect(prefetch).not.toHaveBeenCalled();
});
