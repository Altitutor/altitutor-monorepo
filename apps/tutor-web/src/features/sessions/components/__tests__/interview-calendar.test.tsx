import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { format } from "date-fns";
import { SessionsCalendarView } from "../SessionsCalendarView";
import { TutorTodaySessionsCalendarView } from "../TutorTodaySessionsCalendarView";
import { useAuthStore } from "@/shared/lib/supabase/auth";

function seedRounds(client: QueryClient, rounds: unknown[]) {
  client.setQueryData(["interviews", "rounds", undefined, "current"], { rounds, history: [] });
  client.setQueryData(["interviews", "rounds", undefined, "history", "[]"], []);
}

Object.assign(globalThis, { React });
const push = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
// Monday in Adelaide starts on Sunday UTC. Keep the fixture in the displayed week.
const weeklyCalendarNow = new Date("2026-12-13T14:00:00Z");
const weeklyInterviewStart = "2026-12-13T23:30:00Z";

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(() => jest.useRealTimers());

it("opens an assigned interview from the weekly calendar into its waiting room", () => {
  jest.useFakeTimers({ now: weeklyCalendarNow });
  useAuthStore.setState({ user: null, loading: true });
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  client.setQueryData(["sessions", "list"], []);
  client.setQueryData(["staff", "current", null], { id: "assigned-tutor" });
  client.setQueryData(["interviews", "access", undefined], true);
  seedRounds(client, [
      {
        id: "round-calendar",
        name: "Practice circuit",
        scheduledAt: weeklyInterviewStart,
        startedAt: null,
        phase: "waiting",
        delivery: "online",
        mode: "exam",
        recordingEnabled: false,
        readingTimeSeconds: 60,
        questionTimeSeconds: 480,
        stations: [{ id: "station-1" }],
        students: [],
        tutors: [{ id: "assigned-tutor", name: "Assigned tutor" }],
      },
    ]);
  render(
    <QueryClientProvider client={client}>
      <SessionsCalendarView />
    </QueryClientProvider>,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Interview round Practice circuit" }),
  );
  expect(screen.getByRole("dialog")).toHaveTextContent("Practice circuit");
  fireEvent.click(screen.getByRole("button", { name: "Open waiting room" }));
  expect(push).toHaveBeenCalledWith(
    "/interviews/rounds/round-calendar/waiting",
  );
  client.clear();
});

it("does not show a round merely created by this tutor when they are not assigned to it", () => {
  jest.useFakeTimers({ now: weeklyCalendarNow });
  useAuthStore.setState({ user: null, loading: true });
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  client.setQueryData(["sessions", "list"], []);
  client.setQueryData(["staff", "current", null], { id: "current-tutor" });
  client.setQueryData(["interviews", "access", undefined], true);
  seedRounds(client, [
      {
        id: "created-round",
        name: "Other tutors circuit",
        createdBy: "current-tutor",
        scheduledAt: weeklyInterviewStart,
        startedAt: null,
        phase: "waiting",
        delivery: "online",
        mode: "exam",
        recordingEnabled: false,
        readingTimeSeconds: 60,
        questionTimeSeconds: 480,
        stations: [{ id: "station" }],
        students: [],
        tutors: [{ id: "other-tutor", name: "Other tutor" }],
      },
    ]);
  render(
    <QueryClientProvider client={client}>
      <SessionsCalendarView />
    </QueryClientProvider>,
  );
  expect(
    screen.queryByRole("button", {
      name: "Interview round Other tutors circuit",
    }),
  ).not.toBeInTheDocument();
  client.clear();
});


it.each([true, false])("retries failed calendar access before loading rounds (allowed=%s)", async (hasAccess) => {
  useAuthStore.setState({ user: { id: "retry-actor", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-10-28T00:00:00Z" }, loading: false });
  const client = new QueryClient({defaultOptions: {queries: {staleTime: Infinity, retry: false}}});
  client.setQueryData(["sessions", "list"], []);
  client.setQueryData(["staff", "current", "retry-actor"], {id: "assigned-tutor"});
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
  const view = render(<QueryClientProvider client={client}><SessionsCalendarView /></QueryClientProvider>);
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

it.each([
  { allowance: undefined, end: /2:39 pm/i },
  { allowance: 120, end: /2:41 pm/i },
])("shows Adelaide time and the planned duration in the interview tooltip ($allowance seconds allowance)", async ({ allowance, end }) => {
  useAuthStore.setState({ user: null, loading: true });
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const scheduledAt = "2026-11-06T04:00:00.000Z";
  client.setQueryData(["staff", "current", null], { id: "assigned-tutor" });
  client.setQueryData(["interviews", "access", undefined], true);
  seedRounds(client, [
      {
        id: "dashboard-round",
        rotationAllowanceSeconds: allowance,
        name: "Afternoon interview",
        scheduledAt,
        startedAt: null,
        phase: "waiting",
        delivery: "online",
        mode: "exam",
        recordingEnabled: false,
        readingTimeSeconds: 60,
        questionTimeSeconds: 480,
        stations: [{ id: "station" }],
        students: [],
        tutors: [{ id: "assigned-tutor", name: "Assigned tutor" }],
      },
    ]);

  render(
    <QueryClientProvider client={client}>
      <TutorTodaySessionsCalendarView
        date={format(new Date(scheduledAt), "yyyy-MM-dd")}
        sessions={[]}
      />
    </QueryClientProvider>,
  );
  fireEvent.focus(
    screen.getByRole("button", { name: "Interview round Afternoon interview" }),
  );

  const tooltip = await screen.findByRole("tooltip");
  expect(tooltip).toHaveTextContent("2:30");
  expect(tooltip).toHaveTextContent(end);
  client.clear();
});
