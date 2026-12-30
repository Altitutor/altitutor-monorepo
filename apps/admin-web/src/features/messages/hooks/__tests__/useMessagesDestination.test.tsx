import { act, renderHook, waitFor } from "@testing-library/react";
import { useMemo } from "react";
import { useMessagesDestination } from "../useMessagesDestination";

const mockRead = jest.fn();
jest.mock("@/shared/lib/supabase/client", () => ({
  getSupabaseClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mockRead }) }) }),
  }),
}));
const router = { push: jest.fn(), replace: jest.fn() };
function useDestination(query: string) {
  const params = useMemo(() => new URLSearchParams(query), [query]);
  return useMessagesDestination(params, router);
}
beforeEach(() => {
  jest.clearAllMocks();
  mockRead.mockResolvedValue({ data: null });
});

it("ignores a legacy lookup that finishes after another contact was selected", async () => {
  let finish!: (value: {
    data: { contact_id: string; is_group_chat: boolean };
  }) => void;
  mockRead.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { result, rerender } = renderHook(
    ({ query }) => useDestination(query),
    { initialProps: { query: "conversation=old" } },
  );
  rerender({ query: "contact=new" });
  await act(async () => {
    finish({ data: { contact_id: "old-contact", is_group_chat: false } });
  });
  expect(result.current.activeContactId).toBe("new");
  expect(result.current.activeGroupId).toBeNull();
  expect(router.replace).not.toHaveBeenCalled();
});

it("preserves the conversation and focus of a referenced message", async () => {
  mockRead.mockResolvedValue({
    data: { contact_id: "person", is_group_chat: false },
  });
  const { result } = renderHook(() =>
    useDestination("conversation=old&message=bubble&focus=again"),
  );
  await waitFor(() => expect(result.current.activeContactId).toBe("person"));
  expect(result.current.targetMessageId).toBe("bubble");
  expect(result.current.conversationParam).toBe("old");
  expect(result.current.focus).toBe("again");
  expect(router.replace).not.toHaveBeenCalled();
});

it("canonicalizes an ordinary legacy contact but retains legacy group links", async () => {
  mockRead.mockResolvedValue({
    data: { contact_id: "person", is_group_chat: false },
  });
  const { result, rerender } = renderHook(
    ({ query }) => useDestination(query),
    { initialProps: { query: "conversation=old&search=math" } },
  );
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith(
      "/messages?search=math&contact=person",
    ),
  );
  router.replace.mockClear();
  mockRead.mockResolvedValue({
    data: { contact_id: null, is_group_chat: true },
  });
  rerender({ query: "conversation=closed" });
  await waitFor(() => expect(result.current.activeGroupId).toBe("closed"));
  expect(result.current.activeContactId).toBeNull();
  expect(router.replace).not.toHaveBeenCalled();
});

it("selects, returns to the list and retains contact-scoped compose hints", () => {
  const { result, rerender } = renderHook(
    ({ query }) => useDestination(query),
    {
      initialProps: {
        query: "conversation=old&message=bubble&focus=again&search=math",
      },
    },
  );
  act(() =>
    result.current.select({
      kind: "contact",
      contactId: "person",
      destinationAddress: "family@example.test",
      senderId: "school",
    }),
  );
  expect(router.push).toHaveBeenLastCalledWith(
    "/messages?search=math&contact=person",
  );
  expect(result.current.composeIntent?.senderId).toBe("school");
  expect(result.current.mobileView).toBe("thread");
  rerender({ query: "contact=other&search=math" });
  expect(result.current.composeIntent).toBeNull();
  act(() => result.current.back());
  expect(router.push).toHaveBeenLastCalledWith("/messages?search=math");
  rerender({ query: "search=math" });
  expect(result.current.mobileView).toBe("list");
  expect(result.current.activeContactId).toBeNull();
});

it("retains current selection on an unresolved legacy link and keeps view truthiness distinct from pane identity", async () => {
  const { result, rerender } = renderHook(
    ({ query }) => useDestination(query),
    { initialProps: { query: "contact=person" } },
  );
  rerender({ query: "conversation=missing" });
  await act(async () => {});
  expect(result.current.activeContactId).toBe("person");
  expect(router.replace).not.toHaveBeenCalled();
  rerender({ query: "contact=&group=group" });
  expect(result.current.activeContactId).toBeNull();
  expect(result.current.activeGroupId).toBe("group");
});
