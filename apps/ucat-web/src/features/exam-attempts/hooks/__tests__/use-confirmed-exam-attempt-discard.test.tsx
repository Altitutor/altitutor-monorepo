import React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  ActiveExamAttemptProvider,
  useActiveExamAttempt,
} from "../../context/active-exam-attempt-context";
import { useConfirmedExamAttemptDiscard } from "../use-confirmed-exam-attempt-discard";
import {
  getPracticeCompletion,
  getPracticeSession,
  rememberPracticeCompletion,
  setPracticeSession,
} from "@/features/practice/lib/session-storage";
import type { ActiveExamAttempt } from "@/lib/ucat/exam-attempt/types";

let mockPathname = "/sets/set-2";
jest.mock("next/navigation", () => ({ usePathname: () => mockPathname }));

const attempt = {
  kind: "practice",
  attemptId: "practice-1",
  resourceId: "practice-1",
  label: "Practice",
  resumeHref: "/exam",
  resultsHref: "/progress/practice/1",
  currentSegmentEndsAt: null,
  engineSnapshot: { phase: "question" },
  mockAttemptId: null,
  setAttemptIdsBySetId: {},
  practiceSessionId: "practice-1",
  wasTimed: false,
} as ActiveExamAttempt;
function response(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function Screen({
  target = attempt,
  onConfirmed,
}: {
  target?: ActiveExamAttempt | null;
  onConfirmed: () => void | Promise<void>;
}) {
  const { active, setLocal } = useActiveExamAttempt();
  const discard = useConfirmedExamAttemptDiscard({ target, onConfirmed });
  return (
    <>
      <output data-testid="active">{active?.attemptId ?? "none"}</output>
      <button onClick={() => void discard.confirm()}>Confirm</button>
      <button
        onClick={() =>
          setLocal({
            ...attempt,
            attemptId: "newer",
            resourceId: "newer",
            practiceSessionId: "newer",
          })
        }
      >
        Newer attempt
      </button>
      <output data-testid="pending">{String(discard.pending)}</output>
      {discard.error ? <p role="alert">{discard.error}</p> : null}
    </>
  );
}
let serverActive: ActiveExamAttempt | null;
let discardResponse: () => Promise<Response>;
let activeResponse: (() => Promise<Response>) | undefined;
const originalFetch = global.fetch;
beforeEach(() => {
  mockPathname = "/sets/set-2";
  sessionStorage.clear();
  serverActive = attempt;
  activeResponse = undefined;
  discardResponse = async () => {
    serverActive = null;
    return response({ discarded: true });
  };
  global.fetch = jest.fn(async (input) => {
    if (String(input).endsWith("/discard")) return discardResponse();
    return activeResponse
      ? activeResponse()
      : response({ active: serverActive });
  });
  setPracticeSession({
    mode: "unlimited",
    sessionId: "practice-1",
    filters: { section: "VR" } as never,
    timePerQuestionSeconds: null,
  });
});
afterEach(() => {
  global.fetch = originalFetch;
});
function mount(
  onConfirmed = jest.fn(),
  target: ActiveExamAttempt | null = attempt,
  duplicate = false,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const tree = (nextTarget: ActiveExamAttempt | null) => (
    <QueryClientProvider client={client}>
      <ActiveExamAttemptProvider>
        <Screen target={nextTarget} onConfirmed={onConfirmed} />
        {duplicate ? (
          <Screen target={nextTarget} onConfirmed={onConfirmed} />
        ) : null}
      </ActiveExamAttemptProvider>
    </QueryClientProvider>
  );
  const view = render(tree(target));
  return {
    ...view,
    client,
    onConfirmed,
    changeTarget: (next: ActiveExamAttempt | null) => view.rerender(tree(next)),
  };
}
it("keeps work until confirmation, then clears matching work and continues once across repeated clicks", async () => {
  const pending = deferred<Response>();
  discardResponse = () => pending.promise;
  rememberPracticeCompletion("owner", attempt.attemptId, { answers: [] });
  rememberPracticeCompletion("other-account", "other-practice", { answers: [] });
  const { onConfirmed } = mount();
  await waitFor(() =>
    expect(screen.getByTestId("active")).toHaveTextContent("practice-1"),
  );
  act(() => {
    fireEvent.click(screen.getByText("Confirm"));
    fireEvent.click(screen.getByText("Confirm"));
  });
  expect(screen.getByTestId("pending")).toHaveTextContent("true");
  expect(getPracticeSession()?.sessionId).toBe("practice-1");
  expect(getPracticeCompletion("owner")?.sessionId).toBe(attempt.attemptId);
  expect(onConfirmed).not.toHaveBeenCalled();
  expect(
    jest
      .mocked(global.fetch)
      .mock.calls.filter(([url]) => String(url).endsWith("/discard")),
  ).toHaveLength(1);
  await act(async () => {
    serverActive = null;
    pending.resolve(response({ discarded: true, practiceAccountId: "owner" }));
  });
  await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId("active")).toHaveTextContent("none");
  expect(getPracticeSession()).toBeNull();
  expect(getPracticeCompletion("owner")).toBeNull();
  expect(getPracticeCompletion("other-account")?.sessionId).toBe("other-practice");
  expect(screen.getByTestId("pending")).toHaveTextContent("false");
});

it("preserves a newer active attempt and Practice cache when an older discard finishes", async () => {
  const pending = deferred<Response>();
  discardResponse = () => pending.promise;
  const { onConfirmed } = mount();
  await waitFor(() =>
    expect(screen.getByTestId("active")).toHaveTextContent("practice-1"),
  );
  fireEvent.click(screen.getByText("Confirm"));
  fireEvent.click(screen.getByText("Newer attempt"));
  setPracticeSession({
    mode: "unlimited",
    sessionId: "newer",
    filters: { section: "VR" } as never,
    timePerQuestionSeconds: null,
  });
  await act(async () => {
    serverActive = null;
    pending.resolve(response({ discarded: true }));
  });
  await waitFor(() =>
    expect(screen.getByTestId("pending")).toHaveTextContent("false"),
  );
  expect(screen.getByTestId("active")).toHaveTextContent("newer");
  expect(getPracticeSession()?.sessionId).toBe("newer");
  expect(onConfirmed).not.toHaveBeenCalled();
});

it.each([
  ["HTTP failure", () => Promise.resolve(response({}, 500))],
  ["false result", () => Promise.resolve(response({ discarded: false }))],
  ["missing result", () => Promise.resolve(response({}))],
  [
    "malformed JSON",
    () =>
      Promise.resolve({
        ok: true,
        json: async () => {
          throw new SyntaxError("invalid");
        },
      } as unknown as Response),
  ],
  ["network failure", () => Promise.reject(new Error("offline"))],
])("retains cached work and allows retry after %s", async (_name, failure) => {
  discardResponse = failure;
  const { onConfirmed } = mount();
  await waitFor(() =>
    expect(screen.getByTestId("active")).toHaveTextContent("practice-1"),
  );
  fireEvent.click(screen.getByText("Confirm"));
  await screen.findByRole("alert");
  expect(screen.getByTestId("active")).toHaveTextContent("practice-1");
  expect(getPracticeSession()?.sessionId).toBe("practice-1");
  expect(onConfirmed).not.toHaveBeenCalled();
  discardResponse = async () => {
    serverActive = null;
    return response({ discarded: true });
  };
  fireEvent.click(screen.getByText("Confirm"));
  await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
});
it("retries the continuation after confirmed discard without discarding twice", async () => {
  const onConfirmed = jest
    .fn()
    .mockRejectedValueOnce(new Error("launch failed"))
    .mockResolvedValue(undefined);
  mount(onConfirmed);
  await waitFor(() =>
    expect(screen.getByTestId("active")).toHaveTextContent("practice-1"),
  );
  fireEvent.click(screen.getByText("Confirm"));
  expect(await screen.findByRole("alert")).toHaveTextContent("discarded");
  fireEvent.click(screen.getByText("Confirm"));
  await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(2));
  expect(
    jest
      .mocked(global.fetch)
      .mock.calls.filter(([url]) => String(url).endsWith("/discard")),
  ).toHaveLength(1);
});

it.each(["unmount", "pathname", "history", "target"])(
  "suppresses late continuation after %s while still cleaning matching storage",
  async (change) => {
    const pending = deferred<Response>();
    discardResponse = () => pending.promise;
    const view = mount();
    await waitFor(() =>
      expect(screen.getByTestId("active")).toHaveTextContent("practice-1"),
    );
    fireEvent.click(screen.getByText("Confirm"));
    if (change === "unmount") view.unmount();
    if (change === "pathname") {
      mockPathname = "/progress";
      view.changeTarget(attempt);
    }
    if (change === "history")
      window.dispatchEvent(new PopStateEvent("popstate"));
    if (change === "target")
      view.changeTarget({ ...attempt, attemptId: "different" });
    await act(async () => {
      serverActive = null;
      pending.resolve(response({ discarded: true }));
      await pending.promise;
    });
    if (change !== "unmount")
      await waitFor(() =>
        expect(screen.getByTestId("pending")).toHaveTextContent("false"),
      );
    expect(view.onConfirmed).not.toHaveBeenCalled();
    expect(getPracticeSession()).toBeNull();
  },
);

it("shares one pending discard across two mounted caller instances", async () => {
  const pending = deferred<Response>();
  discardResponse = () => pending.promise;
  const { onConfirmed } = mount(jest.fn(), attempt, true);
  await waitFor(() =>
    expect(screen.getAllByTestId("active")[0]).toHaveTextContent("practice-1"),
  );
  act(() => {
    for (const button of screen.getAllByText("Confirm"))
      fireEvent.click(button);
  });
  expect(
    jest
      .mocked(global.fetch)
      .mock.calls.filter(([url]) => String(url).endsWith("/discard")),
  ).toHaveLength(1);
  await act(async () => {
    serverActive = null;
    pending.resolve(response({ discarded: true }));
  });
  await waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
});

it("preserves newer local work created while the authoritative refresh is pending", async () => {
  const refresh = deferred<Response>();
  const view = mount();
  await waitFor(() =>
    expect(screen.getByTestId("active")).toHaveTextContent("practice-1"),
  );
  activeResponse = () => refresh.promise;
  fireEvent.click(screen.getByText("Confirm"));
  await waitFor(() =>
    expect(
      jest
        .mocked(global.fetch)
        .mock.calls.filter(([url]) => !String(url).endsWith("/discard")),
    ).toHaveLength(2),
  );
  fireEvent.click(screen.getByText("Newer attempt"));
  await act(async () => {
    refresh.resolve(response({ active: null }));
  });
  await waitFor(() =>
    expect(screen.getByTestId("pending")).toHaveTextContent("false"),
  );
  expect(screen.getByTestId("active")).toHaveTextContent("newer");
  expect(view.onConfirmed).not.toHaveBeenCalled();
});
it("does not revive the discarded attempt from a stale refresh response", async () => {
  const view = mount();
  await waitFor(() =>
    expect(screen.getByTestId("active")).toHaveTextContent("practice-1"),
  );
  activeResponse = async () => response({ active: attempt });
  fireEvent.click(screen.getByText("Confirm"));
  await screen.findByRole("alert");
  expect(screen.getByTestId("active")).toHaveTextContent("none");
  expect(view.onConfirmed).not.toHaveBeenCalled();
});
it("retries a failed refresh without repeating confirmed discard", async () => {
  const view = mount();
  await waitFor(() =>
    expect(screen.getByTestId("active")).toHaveTextContent("practice-1"),
  );
  activeResponse = async () => response({}, 500);
  fireEvent.click(screen.getByText("Confirm"));
  expect(await screen.findByRole("alert")).toHaveTextContent("discarded");
  activeResponse = async () => response({ active: null });
  fireEvent.click(screen.getByText("Confirm"));
  await waitFor(() => expect(view.onConfirmed).toHaveBeenCalledTimes(1));
  expect(
    jest
      .mocked(global.fetch)
      .mock.calls.filter(([url]) => String(url).endsWith("/discard")),
  ).toHaveLength(1);
});

it("accepts an equivalent authoritative null published while refresh is pending", async () => {
  const refresh = deferred<Response>();
  const view = mount();
  await waitFor(() =>
    expect(screen.getByTestId("active")).toHaveTextContent("practice-1"),
  );
  activeResponse = () => refresh.promise;
  fireEvent.click(screen.getByText("Confirm"));
  await waitFor(() =>
    expect(
      jest
        .mocked(global.fetch)
        .mock.calls.filter(([url]) => !String(url).endsWith("/discard")),
    ).toHaveLength(2),
  );
  act(() => {
    view.client.setQueryData(["ucat", "active-exam-attempt"], null);
  });
  await act(async () => {
    refresh.resolve(response({ active: null }));
  });
  await waitFor(() => expect(view.onConfirmed).toHaveBeenCalledTimes(1));
});
