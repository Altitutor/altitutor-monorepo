import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { format, startOfWeek, endOfWeek } from "date-fns";
import { schedulingDateKey, schedulingDayBounds, type StudentInterviewRoundSummary } from "@altitutor/shared";
import { StudentTodaySessionsCalendarView } from "../StudentTodaySessionsCalendarView";
import { StudentSessionsCalendarView } from "../StudentSessionsCalendarView";
import { useAuthStore } from "@/shared/lib/supabase/auth";
import { studentSessionsApi } from "@/shared/api/sessions";

function seedRounds(client: QueryClient, rounds: unknown[]) {
  client.setQueryData(["interviews", "rounds", undefined, "current"], { rounds, history: [] });
  client.setQueryData(["interviews", "rounds", undefined, "history", "[]"], []);
}

const venueTimezone = "Australia/Adelaide";

Object.assign(globalThis, { React });
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: jest.fn() }),
}));

it("shows the student their online interview and links to its guarded room", () => {
  useAuthStore.setState({ user: null, loading: true });
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const date = schedulingDateKey(new Date(), venueTimezone);
  const today = new Date(Date.parse(schedulingDayBounds(date, venueTimezone).start) + 10 * 60 * 60_000);
  client.setQueryData(
    [
      "student",
      "sessions",
      format(startOfWeek(today, { weekStartsOn: 1 }), "yyyy-MM-dd"),
      format(endOfWeek(today, { weekStartsOn: 1 }), "yyyy-MM-dd"),
    ],
    [],
  );
  client.setQueryData(["interviews", "access", undefined], { hasAccess: true });
  seedRounds(client, [
      {
        id: "student-circuit",
        name: "Online circuit",
        scheduledAt: today.toISOString(),
        scheduledEndAt: new Date(today.getTime() + 54 * 60_000).toISOString(),
        startedAt: null,
        phase: "waiting",
        delivery: "online",
        mode: "exam",
        version: 1,
        recordingEnabled: false,
        stationCount: 1,
        hasReleasedResults: false,
      } satisfies StudentInterviewRoundSummary,
    ]);
  render(
    <QueryClientProvider client={client}>
      <StudentSessionsCalendarView />
    </QueryClientProvider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Interview round Online circuit" }),
  );
  expect(screen.getByRole("dialog")).toHaveTextContent("Online circuit");
  expect(
    screen.getByRole("link", { name: "Enter waiting room" }),
  ).toHaveAttribute("href", "/interviews/rounds/student-circuit");
  client.clear();
});

it("offers a reload when the timetable request fails", async () => {
  useAuthStore.setState({ user: null, loading: true });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const list = jest
    .spyOn(studentSessionsApi, "list")
    .mockRejectedValue({ code: "42501", message: "permission denied" });
  const view = render(
    <QueryClientProvider client={client}>
      <StudentSessionsCalendarView />
    </QueryClientProvider>,
  );

  try {
    expect(await screen.findByRole("button", { name: "Reload timetable" }))
      .toBeVisible();
    expect(screen.getByText("Your timetable could not be loaded.")).toBeVisible();
  } finally {
    view.unmount();
    client.clear();
    list.mockRestore();
  }
});

function renderToday(overrides: Partial<StudentInterviewRoundSummary>, hasAccess = true) {
  useAuthStore.setState({ user: null, loading: true });
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const date = "2026-10-28";
  const today = new Date(Date.parse(schedulingDayBounds(date, venueTimezone).end) - 20 * 60_000);
  client.setQueryData(["interviews", "access", undefined], { hasAccess });
  seedRounds(client, [
      {
        id: "late-round",
        name: "Late interview",
        scheduledAt: today.toISOString(),
        scheduledEndAt: new Date(today.getTime() + 54 * 60_000).toISOString(),
        startedAt: null,
        phase: "waiting",
        delivery: "online",
        mode: "exam",
        version: 1,
        recordingEnabled: false,
        stationCount: 1,
        hasReleasedResults: false,
        ...overrides,
      } satisfies StudentInterviewRoundSummary,
    ]);
  const view = render(
    <QueryClientProvider client={client}>
      <StudentTodaySessionsCalendarView
        date={date}
        sessions={[]}
      />
    </QueryClientProvider>,
  );
  return { client, ...view };
}

it.each<[Partial<StudentInterviewRoundSummary>, string, string]>([
  [
    { startedAt: "2026-10-28T12:00:00Z", phase: "questions" },
    "Rejoin interview",
    "/interviews/rounds/late-round",
  ],
  [
    { phase: "completed", hasReleasedResults: true },
    "View results",
    "/interviews/rounds/late-round/results",
  ],
])(
  "keeps an after-hours round reachable with the right lifecycle action",
  (overrides, label, href) => {
    const { client } = renderToday(overrides);
    fireEvent.click(
      screen.getByRole("button", { name: "Interview round Late interview" }),
    );
    expect(screen.getByRole("link", { name: label })).toHaveAttribute(
      "href",
      href,
    );
    client.clear();
  },
);

it.each<Partial<StudentInterviewRoundSummary>>([{ phase: "completed", hasReleasedResults: false }, { delivery: "in_person" }])(
  "never offers an online join for an in-person or completed round",
  (overrides) => {
    const { client } = renderToday(overrides);
    fireEvent.click(
      screen.getByRole("button", { name: "Interview round Late interview" }),
    );
    expect(
      screen.queryByRole("link", { name: /waiting|rejoin|results/i }),
    ).not.toBeInTheDocument();
    client.clear();
  },
);

it("hides cached interview rounds after enrolment access is lost", () => {
  const { client } = renderToday({}, false);
  expect(
    screen.queryByRole("button", { name: "Interview round Late interview" }),
  ).not.toBeInTheDocument();
  client.clear();
});


it.each([true, false])("retries failed calendar access before loading rounds (allowed=%s)", async (hasAccess) => {
  useAuthStore.setState({ user: { id: "retry-actor", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-10-28T00:00:00Z" }, loading: false });
  const client = new QueryClient({defaultOptions: {queries: {staleTime: Infinity, retry: false}}});
  let accessRequests = 0;
  let roundRequests = 0;
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (input) => {
    if (String(input) === "/api/interviews/access") {
      accessRequests++;
      return {ok: accessRequests > 1, status: accessRequests > 1 ? 200 : 503, json: async () => ({hasAccess})} as Response;
    }
    const roundUrl = new URL(String(input), "https://portal.test");
    if (roundUrl.pathname === "/api/interviews/rounds") {
      expect(roundUrl.searchParams.get("summary")).toBe("1");
      roundRequests++;
      return {ok: true, json: async () => ({ rounds: [], history: [] })} as unknown as Response;
    }
    throw new Error(`Unexpected request: ${String(input)}`);
  });
  const view = render(<QueryClientProvider client={client}><StudentTodaySessionsCalendarView date={format(new Date(), "yyyy-MM-dd")} sessions={[]} /></QueryClientProvider>);
  try {
    fireEvent.click(await screen.findByRole("button", {name: "Retry"}));
    await waitFor(() => expect(screen.queryByRole("button", {name: "Retry"})).not.toBeInTheDocument());
    expect(accessRequests).toBe(2);
    expect(roundRequests).toBe(hasAccess ? 1 : 0);
  } finally {
    view.unmount();
    client.clear();
    global.fetch = originalFetch;
    useAuthStore.setState({user: null, loading: true});
  }
});

it("shows the interview details tooltip when its calendar event receives focus", async () => {
  const { client } = renderToday({});
  fireEvent.focus(
    screen.getByRole("button", { name: "Interview round Late interview" }),
  );

  expect(await screen.findByRole("tooltip")).toHaveTextContent("Late interview");
  client.clear();
});
