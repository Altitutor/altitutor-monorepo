import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/shared/test-utils";
import { ManualMeetingModal } from "../ManualMeetingModal";

const mockOriginalSession = jest.fn();
const mockDurationSetting = jest.fn();
const mockCalendarTimezone = jest.fn();

jest.mock("@/features/scheduling/hooks/useVenueTimezone", () => ({
  useVenueTimezone: () => ({ data: "Australia/Adelaide" }),
}));
jest.mock("@/features/scheduling/hooks/useCalendarTimezone", () => ({
  useCalendarTimezone: () => ({ data: mockCalendarTimezone() }),
}));

jest.mock("@/shared/hooks", () => ({
  useCurrentStaff: () => ({ data: null }),
}));
jest.mock("@/features/sessions/api/sessions", () => ({
  sessionsApi: {
    getSessionWithTutorLog: (...args: unknown[]) =>
      mockOriginalSession(...args),
    getAllSessionsWithDetails: async () => ({
      sessions: [],
      classesById: {},
      subjectsById: {},
      sessionStaff: {},
      sessionStudents: {},
      tutorLogs: {},
    }),
  },
}));
jest.mock("../../api/settings", () => ({
  bookingSettingsApi: {
    getSessionDurationMinutes: () => mockDurationSetting(),
  },
}));
jest.mock("../../api/meeting-family", () => ({
  getMeetingFamilySuggestions: async (
    _students: string[],
    parents: string[],
  ) => ({
    students: [],
    parents: parents.length
      ? []
      : [
          {
            id: "00000000-0000-4000-8000-000000000003",
            first_name: "Suggested",
            last_name: "Parent",
          },
        ],
  }),
}));
jest.mock("@/shared/lib/supabase/client", () => ({
  getSupabaseClient: () => {
    const result = { data: [], error: null };
    const query = {
      select: () => query,
      order: () => query,
      range: () => query,
      not: () => query,
      filter: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => ({ data: null, error: null }),
      then: (resolve: (value: typeof result) => void) =>
        Promise.resolve(result).then(resolve),
    };
    return { from: () => query };
  },
}));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = jest.fn();
});
beforeEach(() => {
  mockOriginalSession.mockReset();
  mockCalendarTimezone.mockReturnValue(null);
  mockDurationSetting.mockResolvedValue(60);
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => ({
    ok: true,
    json: async () =>
      init?.method === "POST"
        ? { sessionId: "created-meeting" }
        : url.endsWith('/created-meeting')
          ? {
              format: 'in_person', status: 'booked', invitations: [{
                id: 'fictional-invitation', recipientId: '00000000-0000-4000-8000-000000000004',
                recipientKind: 'staff', name: 'Busy Staff', selected: true, status: 'pending', url: 'https://fixture.test/b/m_fictional',
              }],
            }
          : [
            {
              staff_id: "00000000-0000-4000-8000-000000000004",
              reason: "Staff has a blockout",
            },
          ],
  })) as jest.Mock;
});

it("shows the proposed meeting in the schedule calendar before booking", async () => {
  renderWithProviders(
    <ManualMeetingModal isOpen onClose={jest.fn()} sessionType="CHECK_IN" />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  const calendar = await screen.findByLabelText("Sessions calendar");
  expect(within(calendar).getByText("Preview: Check-in")).toBeVisible();
});

it("keeps flexible participant lists and makes family suggestions optional", async () => {
  renderWithProviders(
    <ManualMeetingModal
      isOpen
      onClose={jest.fn()}
      sessionType="ADMIN_MEETING"
      initialPrefill={{
        students: [
          {
            id: "00000000-0000-4000-8000-000000000001",
            first_name: "First",
            last_name: "Student",
          },
          {
            id: "00000000-0000-4000-8000-000000000002",
            first_name: "Second",
            last_name: "Student",
          },
        ],
      }}
    />,
  );
  expect(screen.getByText("Students (2)")).toBeVisible();
  expect(screen.getByRole("list", { name: "Students" })).toBeVisible();
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
  expect(screen.getByText("Parents (0)")).toBeVisible();
  fireEvent.click(
    await screen.findByRole("button", { name: "Add parent Suggested Parent" }),
  );
  expect(screen.getByText("Parents (1)")).toBeVisible();
  expect(screen.getByText("Suggested Parent")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(await screen.findByLabelText("Sessions calendar")).toBeInTheDocument();
});

it("plans a shared trial for selected siblings without booking before enquiry confirmation", async () => {
  const onConfirm = jest.fn();
  const children = [
    { id: "00000000-0000-4000-8000-000000000001", label: "Riley" },
    { id: "00000000-0000-4000-8000-000000000002", label: "Casey" },
    { id: "00000000-0000-4000-8000-000000000003", label: "Jordan" },
  ];
  renderWithProviders(
    <ManualMeetingModal isOpen onClose={jest.fn()} sessionType="TRIAL_SESSION"
      trialPlan={{ students: children, onConfirm }} />,
  );

  expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Add student Riley" }));
  fireEvent.click(screen.getByRole("button", { name: "Add student Casey" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(await screen.findByText("Riley, Casey")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Save trial time" }));

  expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({
    input: expect.objectContaining({ type: "TRIAL_SESSION", studentIds: [children[0].id, children[1].id] }),
  }));
  expect(fetch).not.toHaveBeenCalledWith("/api/sessions/manual-meeting", expect.objectContaining({ method: "POST" }));
});

it("allows confirmation despite an availability warning and keeps messaging optional after booking", async () => {
  const onCreated = jest.fn();
  renderWithProviders(
    <ManualMeetingModal
      isOpen
      onClose={jest.fn()}
      sessionType="CHECK_IN"
      onBookingCreated={onCreated}
      initialPrefill={{
        staff: [
          {
            id: "00000000-0000-4000-8000-000000000004",
            first_name: "Busy",
            last_name: "Staff",
          },
        ],
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(
    await screen.findByText(/Busy Staff: Staff has a blockout/),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(
    await screen.findByText(/Busy Staff: Staff has a blockout/),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Confirm booking" }));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      "/api/sessions/manual-meeting",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining('"type":"CHECK_IN"'),
      }),
    ),
  );
  expect(await screen.findByText("Check-in booked successfully")).toBeVisible();
  expect(await screen.findByRole('button', { name: 'Send text', exact: true })).toBeVisible();
  expect(fetch).not.toHaveBeenCalledWith('/api/sessions/manual-meeting/created-meeting', expect.objectContaining({ method: 'POST' }));
  expect(onCreated).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(onCreated).toHaveBeenCalledWith("created-meeting", [
    "00000000-0000-4000-8000-000000000004",
  ]);
});

it("only shows staff participant controls when booking a staff interview", () => {
  renderWithProviders(
    <ManualMeetingModal
      isOpen
      onClose={jest.fn()}
      sessionType="STAFF_INTERVIEW"
    />,
  );
  expect(screen.getByRole("heading", { name: "Staff (0)" })).toBeVisible();
  expect(
    screen.queryByRole("heading", { name: /^Students/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: /^Parents/ }),
  ).not.toBeInTheDocument();
});

it("keeps the last valid staff interview time when a partial time is typed", async () => {
  const uncaught: unknown[] = [];
  const onError = (event: ErrorEvent) => {
    uncaught.push(event.error);
  };
  window.addEventListener("error", onError);
  try {
    renderWithProviders(
      <ManualMeetingModal
        isOpen
        onClose={jest.fn()}
        sessionType="STAFF_INTERVIEW"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    const trigger = await screen.findByRole("button", { name: "Start time" });
    expect(trigger).toHaveTextContent("9:00 am");
    fireEvent.click(trigger);
    const search = await screen.findByPlaceholderText(
      "Type a time, e.g. 4, 415, or 1615",
    );
    for (const partial of ["", "09:", "25:99", "--"]) {
      fireEvent.change(search, { target: { value: partial } });
      fireEvent.blur(search);
      expect(trigger).toHaveTextContent("9:00 am");
    }
    fireEvent.change(search, { target: { value: "1617" } });
    fireEvent.click(await screen.findByRole("option", { name: "4:17 pm" }));
    expect(trigger).toHaveTextContent("4:17 pm");
    expect(uncaught).toEqual([]);
  } finally {
    window.removeEventListener("error", onError);
  }
});

it("previews the Adelaide start time and duration as separate properties", async () => {
  mockOriginalSession.mockResolvedValue({
    session: {
      start_at: "2026-11-02T05:00:00Z",
      end_at: "2026-11-02T06:00:00Z",
      subject: null,
    },
    sessionsStudents: [],
    sessionsParents: [],
    sessionsStaff: [],
  });
  renderWithProviders(
    <ManualMeetingModal
      isOpen
      onClose={jest.fn()}
      sessionType="ADMIN_MEETING"
      originalSessionId="00000000-0000-4000-8000-000000000009"
    />,
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByText("3:30pm, Mon 2 Nov")).toBeVisible();
  expect(screen.getByText("60 minutes")).toBeVisible();
});

it("waits for existing meeting hydration before allowing a reschedule", () => {
  mockOriginalSession.mockReturnValue(new Promise(() => {}));
  renderWithProviders(
    <ManualMeetingModal
      isOpen
      onClose={jest.fn()}
      sessionType="TRIAL_SESSION"
      originalSessionId="00000000-0000-4000-8000-000000000009"
    />,
  );
  expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  expect(screen.getByText("Loading existing meeting…")).toBeVisible();
});

it("applies a configured duration after it loads", async () => {
  mockDurationSetting.mockResolvedValue(75);
  renderWithProviders(
    <ManualMeetingModal
      isOpen
      onClose={jest.fn()}
      sessionType="TRIAL_SESSION"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Duration" })).toHaveTextContent(
      "75",
    ),
  );
});

it("keeps the same appointment when switching between two dates and clocks", async () => {
  mockCalendarTimezone.mockReturnValue("Australia/Brisbane");
  mockOriginalSession.mockResolvedValue({
    session: {
      start_at: "2026-11-02T13:45:00Z",
      end_at: "2026-11-02T14:45:00Z",
      subject: null,
    },
    sessionsStudents: [],
    sessionsParents: [],
    sessionsStaff: [],
  });
  renderWithProviders(
    <ManualMeetingModal
      isOpen
      onClose={jest.fn()}
      sessionType="ADMIN_MEETING"
      originalSessionId="00000000-0000-4000-8000-000000000009"
    />,
  );
  await waitFor(() => expect(screen.getByRole("button", { name: "Next" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  const start = screen.getByRole("button", { name: "Start time" });
  expect(start).toHaveTextContent("12:15 am");
  fireEvent.click(screen.getByRole("button", { name: "Australia/Brisbane" }));
  expect(start).toHaveTextContent("11:45 pm");
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByText("11:45pm, Mon 2 Nov")).toBeVisible();
  expect(screen.getByText("12:15am, Tue 3 Nov")).toBeVisible();
  expect(screen.getByText("60 minutes")).toBeVisible();
});
