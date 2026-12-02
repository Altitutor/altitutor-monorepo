import React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  ActiveExamAttemptProvider,
  useActiveExamAttempt,
} from "../../context/active-exam-attempt-context";
import { ExamAttemptHeaderPill } from "../exam-attempt-header-pill";
import { ExamAttemptConflictDialog } from "../exam-attempt-conflict-dialog";
import {
  ExamExperienceProvider,
  useExamExperience,
} from "@/features/exam-experience/context/exam-experience-context";
import { PracticePage } from "@/features/practice/components/practice-page";
import { useBeginExamRoute } from "../../hooks/use-begin-exam-route";
import { useExamAttemptLaunchPreflight } from "../../hooks/use-exam-attempt-launch-preflight";
import {
  getPracticeSession,
  setPracticeSession,
} from "@/features/practice/lib/session-storage";
import type { ActiveExamAttempt } from "@/lib/ucat/exam-attempt/types";
import type { PracticeSelectionInput } from "@/features/practice/model/types";

const mockPush = jest.fn();
const mockRouter = { push: mockPush, replace: jest.fn(), back: jest.fn() };
let mockPathname = "/practice";
jest.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useRouter: () => mockRouter,
}));
// Unrelated catalogue and presentation fixtures; discard, launch, cache and storage remain real.
jest.mock("@/features/layout", () => ({
  UcatPageHeader: () => <h1>Practice</h1>,
}));
jest.mock("@/shared/hooks/use-ucat-stagger-motion", () => ({
  useUcatStaggerMotion: () => ({ containerVariants: {}, itemVariants: {} }),
}));
jest.mock("@/features/practice/components/stem-filters-panel", () => ({
  STEM_FILTERS_STEP_COPY: [{ title: "Practice", subtitle: "Choose" }],
  StemFiltersPanel: ({ actionButton }: { actionButton: React.ReactNode }) => (
    <>{actionButton}</>
  ),
}));
jest.mock("@/features/practice/hooks/use-practice-filters", () => ({
  usePracticeFilters: () => ({
    input: mockInput,
    selectedSection: { id: "section-1" },
    selectedSectionLabel: "VR",
    selectedCategories: [],
    questionCountMode: "set",
  }),
}));
jest.mock("@/features/ucat-access/hooks/use-quota-usage", () => ({
  useQuotaUsage: () => ({ data: undefined }),
}));
jest.mock("@/features/ucat-access/context/upsell-dialog-context", () => ({
  useQuotaLimitDialog: () => ({ openQuotaLimit: jest.fn() }),
}));
jest.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => ({
    rpc: async () => ({
      data: {
        source_type: "set",
        set_detail: {
          id: "new-set",
          name: "Set",
          description: null,
          stems: [],
          time_limit_seconds: null,
        },
        stem_details: [],
      },
      error: null,
    }),
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              id: "new-mock",
              name: "Mock",
              instructions_text: null,
              sets: [],
            },
            error: null,
          }),
        }),
      }),
    }),
  }),
}));
const mockInput: PracticeSelectionInput = {
  section: "verbal_reasoning",
  unansweredOnly: false,
  incorrectOnly: false,
  categoryIds: [],
  timeMode: "off",
  timeSpeedMultiplier: 1,
  customTimeMinutes: null,
  questionCount: 1,
  timePerQuestionSeconds: null,
};
const oldAttempt = {
  kind: "practice",
  attemptId: "old-practice",
  resourceId: "old-practice",
  label: "Practice",
  resumeHref: "/exam",
  exitHref: "/practice",
  resultsHref: "/progress/practice/old",
  engineSnapshot: { phase: "question" },
  currentSegmentEndsAt: null,
  practiceSessionId: "old-practice",
  mockAttemptId: null,
  setAttemptIdsBySetId: {},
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
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
let active: ActiveExamAttempt | null;
let discard: () => Promise<Response>;
let launch: () => Promise<Response>;
const originalFetch = global.fetch;
beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  mockPathname = "/practice";
  active = oldAttempt;
  setPracticeSession({
    mode: "unlimited",
    sessionId: "old-practice",
    filters: mockInput,
    timePerQuestionSeconds: null,
  });
  discard = async () => {
    active = null;
    return response({ discarded: true });
  };
  launch = async () =>
    response({
      id: "new-practice",
      stems: [{ id: "stem-1" }],
      questionCount: 1,
      totalMatchingQuestions: 1,
    });
  global.fetch = jest.fn(async (url) => {
    if (String(url).endsWith("/discard")) return discard();
    if (
      String(url).endsWith("/begin") ||
      String(url).endsWith("/practice-sessions")
    )
      return launch();
    return response({ active });
  });
});
afterEach(() => {
  global.fetch = originalFetch;
});
function Indicator() {
  return (
    <output data-testid="active">
      {useActiveExamAttempt().active?.attemptId ?? "none"}
    </output>
  );
}
function mount(children: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ActiveExamAttemptProvider>
        <Indicator />
        {children}
      </ActiveExamAttemptProvider>
    </QueryClientProvider>,
  );
}
function Exit() {
  const { requestExit } = useExamExperience();
  return <button onClick={requestExit}>Exit test</button>;
}
function Launch({ kind }: { kind: "set" | "mock" }) {
  const begin = useBeginExamRoute({
    kind,
    resourceId: `new-${kind}`,
    title: "New",
    exitHref: "/sets",
  });
  const gate = useExamAttemptLaunchPreflight({
    kind,
    resourceId: `new-${kind}`,
    onLaunch: begin,
  });
  return (
    <>
      <button onClick={gate.requestLaunch}>Launch test</button>
      <ExamAttemptConflictDialog
        open={!!gate.conflictActive}
        active={gate.conflictActive}
        pendingLabel="new exam"
        isDiscarding={gate.isDiscarding}
        error={gate.discardError}
        onDiscardAndContinue={() => void gate.discardConflictAndLaunch()}
        onCancel={gate.cancelConflict}
      />
    </>
  );
}
async function loaded() {
  await waitFor(() =>
    expect(screen.getByTestId("active")).toHaveTextContent("old-practice"),
  );
}
it("keeps the real header confirmation actionable on failure and clears matching Practice on retry", async () => {
  discard = async () => response({ discarded: false });
  mount(<ExamAttemptHeaderPill />);
  await loaded();
  fireEvent.click(screen.getByRole("button", { name: "Discard attempt" }));
  fireEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Discard attempt",
    }),
  );
  await screen.findByRole("alert");
  expect(getPracticeSession()?.sessionId).toBe("old-practice");
  const pending = deferred<Response>();
  discard = () => pending.promise;
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByRole("button", { name: "Keep attempt" })).toBeDisabled();
  await act(async () => {
    active = null;
    pending.resolve(response({ discarded: true }));
  });
  await waitFor(() =>
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
  );
  expect(getPracticeSession()).toBeNull();
});
it("retains fullscreen retry and the captured exit destination after cache cleanup", async () => {
  mockPathname = "/exam";
  discard = async () => response({ discarded: false });
  mount(
    <ExamExperienceProvider>
      <Exit />
    </ExamExperienceProvider>,
  );
  await loaded();
  fireEvent.click(screen.getByText("Exit test"));
  fireEvent.click(screen.getByRole("button", { name: "Exit and discard" }));
  fireEvent.click(screen.getByRole("button", { name: "Discard attempt" }));
  await screen.findByText(/couldn't discard/);
  expect(mockPush).not.toHaveBeenCalled();
  discard = async () => {
    active = null;
    return response({ discarded: true });
  };
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/practice"));
  expect(getPracticeSession()).toBeNull();
});
it.each(["set", "mock"] as const)(
  "does not navigate when the real %s launch returns after its screen unmounts",
  async (kind) => {
    const pending = deferred<Response>();
    launch = () => pending.promise;
    const view = mount(<Launch kind={kind} />);
    await loaded();
    fireEvent.click(screen.getByText("Launch test"));
    fireEvent.click(
      screen.getByRole("button", { name: "Discard & start new" }),
    );
    await waitFor(() =>
      expect(
        jest
          .mocked(global.fetch)
          .mock.calls.some(([url]) => String(url).endsWith("/begin")),
      ).toBe(true),
    );
    view.unmount();
    await act(async () => {
      pending.resolve(
        response({
          attempt: { ...oldAttempt, kind, attemptId: "new-attempt" },
          resumed: false,
        }),
      );
    });
    expect(mockPush).not.toHaveBeenCalled();
  },
);
it("does not navigate when the real Practice creation returns after unmount", async () => {
  const pending = deferred<Response>();
  launch = () => pending.promise;
  const view = mount(<PracticePage />);
  await loaded();
  fireEvent.click(screen.getByRole("button", { name: "Start practice" }));
  fireEvent.click(screen.getByRole("button", { name: "Discard & start new" }));
  await waitFor(() =>
    expect(
      jest
        .mocked(global.fetch)
        .mock.calls.some(([url]) => String(url).endsWith("/practice-sessions")),
    ).toBe(true),
  );
  view.unmount();
  await act(async () => {
    pending.resolve(
      response({
        id: "new-practice",
        stems: [{ id: "stem-1" }],
        questionCount: 1,
        totalMatchingQuestions: 1,
      }),
    );
  });
  expect(mockPush).not.toHaveBeenCalled();
});
it("retries failed Practice creation without a second discard", async () => {
  launch = async () => response({}, 500);
  mount(<PracticePage />);
  await loaded();
  fireEvent.click(screen.getByRole("button", { name: "Start practice" }));
  fireEvent.click(screen.getByRole("button", { name: "Discard & start new" }));
  await screen.findByText(/couldn't finish the next step/);
  launch = async () =>
    response({
      id: "new-practice",
      stems: [{ id: "stem-1" }],
      questionCount: 1,
      totalMatchingQuestions: 1,
    });
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/exam"));
  expect(
    jest
      .mocked(global.fetch)
      .mock.calls.filter(([url]) => String(url).endsWith("/discard")),
  ).toHaveLength(1);
});
