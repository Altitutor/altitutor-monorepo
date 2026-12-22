import * as React from "react";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { renderWithProviders } from "@/shared/test-utils";
import type { SavedView, Tables } from "@altitutor/shared";
import { ToolbarViewsProvider } from "@altitutor/ui";
import { ConfiguredViewCount } from "@/features/quick-filters/components/configured-view-count";
import { SessionsTable } from "../SessionsTable";
import { sessionsApi } from "../../api/sessions";
import { ClassSessionsTab } from "@/features/classes/components/modal/tabs/ClassSessionsTab";
import { resolveSessionRelativeDates } from "../../utils/sessionViewTimezone";
import { useAdminPageViewParam } from "@/shared/hooks/useAdminPageViewParam";

let mockCalendarTimezone = "Australia/Adelaide";
let testQueryClient: QueryClient;
const mockCalendarPreferenceRequests = jest.fn();
let mockUrl = "/sessions";
let mockUrlBacked = false;
let mockHistory: string[] = [];
let mockHistoryIndex = 0;
const mockUrlListeners = new Set<() => void>();
const mockNavigate = (url: string) => {
  if (!mockUrlBacked) return;
  mockUrl = url;
  mockUrlListeners.forEach((listener) => listener());
};
const mockRouter = {
  replace: (url: string) => {
    if (mockUrlBacked) mockHistory[mockHistoryIndex] = url;
    mockNavigate(url);
  },
  push: (url: string) => {
    if (mockUrlBacked) {
      mockHistory = [...mockHistory.slice(0, mockHistoryIndex + 1), url];
      mockHistoryIndex++;
    }
    mockNavigate(url);
  },
};
jest.mock("@altitutor/ui", () => ({
  ...jest.requireActual("@altitutor/ui"),
  useCalendarTimezones: (enabled = true) => {
    mockCalendarPreferenceRequests(enabled);
    return {
      timezone: mockCalendarTimezone, venueTimezone: "Australia/Adelaide", ready: true,
      isError: false, retry: jest.fn(),
    };
  },
}));
jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
  usePathname: () => "/sessions",
  useSearchParams: () => {
    const url = React.useSyncExternalStore(
      (listener) => { mockUrlListeners.add(listener); return () => { mockUrlListeners.delete(listener); }; },
      () => mockUrl,
    );
    return React.useMemo(() => new URL(url, "http://localhost").searchParams, [url]);
  },
}));
jest.mock("@/shared/hooks", () => ({
  useCurrentStaff: () => ({ data: { id: "staff-1" } }),
}));
jest.mock("@/features/quick-filters/hooks/useQuickFilters", () => ({
  useQuickFilters: () => ({ data: [] }),
}));
jest.mock("@/shared/lib/supabase/client", () => ({
  getSupabaseClient: () => ({
    rpc: async () => ({ data: { students: [], total: 0 }, error: null }),
  }),
}));
jest.mock("@/features/staff/api/staff", () => ({
  staffApi: { listMinimal: async () => ({ staff: [], total: 0 }) },
}));
jest.mock("@/features/reconciliation/api/reconciliation", () => ({
  reconciliationApi: { getUninvoicedSessions: async () => [] },
}));
jest.mock("../../hooks/useInterviewRoundEvents", () => ({
  useInterviewRoundEvents: () => ({ data: [] }),
}));
jest.mock("../../api/sessions", () => ({
  sessionsApi: { getAllSessionsWithDetails: jest.fn(async () => ({
    sessions: [], sessionStudents: {}, sessionStaff: {}, tutorLogs: {},
    classesById: {}, subjectsById: {},
  })) },
}));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = jest.fn();
});

const savedPast = {
  id: "saved-past", target_entity: "sessions", name: "Past", user_id: null,
  created_at: "", updated_at: "",
  config: {
    $display: [{
      version: 1, layout: "table", sortBy: "start_at", sortDirection: "desc",
      groupBy: null,
      filters: {
        to: ["$YESTERDAY$"],
        date__relative: [{ toKey: "to", token: "$YESTERDAY$", fromKey: "from", operator: "on_or_before" }],
      },
      visibleColumns: ["date", "time", "class", "planned_attendance", "actual_attendance", "absence_treatment", "invoice"],
    }],
    $seed_key: ["builtin:sessions:context-past:scope:student"],
    $seed_scope: ["student"],
    $show_badge: [false],
  },
};

const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
function setDeviceTimezone(timezone: string) {
  jest.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (this: Intl.DateTimeFormat) {
    return { ...resolvedOptions.call(this), timeZone: timezone };
  });
}

function Attendance({ initialMode = "calendar", onPresetApply, views = [savedPast] }: {
  initialMode?: "calendar" | "table";
  onPresetApply?: jest.Mock;
  views?: SavedView[];
}) {
  testQueryClient = useQueryClient();
  const [mode, setMode] = React.useState<"calendar" | "table">(initialMode);
  return <ToolbarViewsProvider value={{
    userId: null, persistedViews: views,
    seedViews: async () => {}, save: async () => savedPast,
  }}>
    <SessionsTable studentId="student-1" attendanceView="student" skipUrlSync
      initialCalendarDate="2026-12-21"
      renderMode={mode} toolbarView={{
        value: mode,
        options: [{ value: "table", label: "Table" }, { value: "calendar", label: "Calendar" }],
        onChange: (value) => setMode(value as "calendar" | "table"),
        onPresetApply: (settings) => {
          onPresetApply?.(settings);
          if (settings.layout === "table" || settings.layout === "calendar") setMode(settings.layout);
        },
      }} />
  </ToolbarViewsProvider>;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date("2026-12-21T22:00:00Z"));
  mockCalendarTimezone = "Australia/Adelaide";
  mockUrl = "/sessions";
  mockUrlBacked = false;
  mockHistory = [];
  mockHistoryIndex = 0;
  jest.clearAllMocks();
});

afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it.each([
  ["America/Los_Angeles", "2026-12-20"],
  ["Australia/Adelaide", "2026-12-21"],
])("uses the device day for saved Past from calendar in %s", async (timezone, cutoff) => {
  setDeviceTimezone(timezone);
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  renderWithProviders(<Attendance />);
  await user.click(screen.getByRole("button", { name: "Upcoming" }));
  expect(screen.getByRole("button", { name: "Past" })).toHaveAttribute("data-saved-view-id", "saved-past");
  await user.click(screen.getByRole("button", { name: "Past" }));
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ studentId: "student-1", rangeEnd: cutoff, ascending: false }),
  ));
  expect(screen.getByRole("button", { name: "Past", pressed: true })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "All sessions" }));
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenLastCalledWith(
    expect.objectContaining({ studentId: "student-1", rangeEnd: undefined, ascending: true }),
  ));
});

it.each([
  ["Australia/Adelaide", "America/Los_Angeles", "2026-12-21"],
  ["America/Los_Angeles", "Australia/Adelaide", "2026-12-22"],
])("resolves a saved calendar using its destination timezone from %s to %s", async (device, calendar, day) => {
  setDeviceTimezone(device);
  mockCalendarTimezone = calendar;
  const calendarView = {
    ...savedPast, id: "calendar-today", name: "Calendar today",
    config: {
      $display: [{
        version: 1, layout: "calendar", sortBy: "start_at", sortDirection: "asc", groupBy: null,
        filters: { from: ["$TODAY$"], date__relative: [{ fromKey: "from", toKey: "to", token: "$TODAY$", operator: "on_or_after" }] },
        visibleColumns: ["date", "time", "class"],
      }],
    },
  };
  const onPresetApply = jest.fn();
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  renderWithProviders(<Attendance initialMode="table" onPresetApply={onPresetApply} views={[calendarView]} />);
  expect(mockCalendarPreferenceRequests).toHaveBeenCalledWith(true);
  await user.click(screen.getByRole("button", { name: "Calendar today" }));
  expect(onPresetApply).toHaveBeenCalledWith(expect.objectContaining({
    layout: "calendar", filters: expect.objectContaining({ from: [day] }),
  }));
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ timezone: calendar }),
  ));
});

it.each([
  ["table", "2026-12-20"],
  ["calendar", "2026-12-21"],
] as const)("normalizes legacy views with the existing %s defaults", async (mode, cutoff) => {
  setDeviceTimezone("America/Los_Angeles");
  const legacy = { ...savedPast, id: "legacy", name: "Legacy", config: { to: ["$YESTERDAY$"] } };
  const onPresetApply = jest.fn();
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  renderWithProviders(<Attendance initialMode={mode} onPresetApply={onPresetApply} views={[legacy]} />);
  await user.click(screen.getByRole("button", { name: "Legacy" }));
  expect(onPresetApply).toHaveBeenCalledWith(expect.objectContaining({
    layout: mode, sortBy: "start_at", sortDirection: "asc", groupBy: null,
    visibleColumns: ["date", "time", "class", "planned_attendance", "actual_attendance", "absence_treatment", "invoice"],
    filters: { to: [cutoff] },
  }));
  if (mode === "table") {
    await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
      expect.objectContaining({ rangeEnd: cutoff, ascending: true }),
    ));
  }
});

it.each([
  ["table", "America/Los_Angeles", "2026-12-20", undefined],
  ["calendar", "America/Los_Angeles", "2026-12-21", "Australia/Adelaide"],
])("counts relative %s views using the same date bounds as the table", async (layout, device, cutoff, timezone) => {
  setDeviceTimezone(device);
  const view = {
    ...savedPast,
    config: { ...savedPast.config, $display: [{ ...savedPast.config.$display[0], layout }] },
  };
  renderWithProviders(<ConfiguredViewCount view={view} />);
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ rangeEnd: cutoff, timezone }),
  ));
});

const calendarToday = {
  ...savedPast, id: "calendar-today", name: "Calendar today",
  config: {
    $display: [{
      version: 1, layout: "calendar", sortBy: "start_at", sortDirection: "asc", groupBy: null,
      filters: { from: ["$TODAY$"], date__relative: [{ fromKey: "from", toKey: "to", token: "$TODAY$", operator: "on_or_after" }] },
      visibleColumns: ["date", "time", "class"],
    }],
  },
};

it("resolves relative dates and restores selection when the layout is switched back", async () => {
  setDeviceTimezone("America/Los_Angeles");
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  renderWithProviders(<Attendance initialMode="table" />);
  await user.click(screen.getByRole("button", { name: "Upcoming" }));
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ rangeStart: "2026-12-21", timezone: undefined }),
  ));
  await user.click(screen.getByRole("button", { name: "Display options" }));
  await user.click(screen.getByRole("button", { name: "Calendar" }));
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ rangeStart: "2026-12-22", timezone: "Australia/Adelaide" }),
  ));
  expect(screen.getByRole("button", { name: "Upcoming", pressed: false })).toBeVisible();
  await user.click(within(screen.getByLabelText("View layout")).getByRole("button", { name: "Table" }));
  await waitFor(() => {
    const keys = testQueryClient.getQueryCache().findAll({ queryKey: ["sessions", "withDetails"], type: "active" })
      .map((query) => query.queryKey);
    expect(keys).toContainEqual(expect.arrayContaining(["2026-12-21"]));
    expect(keys).not.toContainEqual(expect.arrayContaining(["2026-12-22"]));
  });
  expect(screen.getByRole("button", { name: "Upcoming", pressed: true })).toBeVisible();
});

it("re-resolves a selected calendar view when preferences arrive after applying it", async () => {
  setDeviceTimezone("America/Los_Angeles");
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  const { rerender } = renderWithProviders(<Attendance initialMode="table" views={[calendarToday]} />);
  await user.click(screen.getByRole("button", { name: "Calendar today" }));
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ rangeStart: "2026-12-22", timezone: "Australia/Adelaide" }),
  ));
  mockCalendarTimezone = "America/Los_Angeles";
  rerender(<Attendance initialMode="table" views={[calendarToday]} />);
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenLastCalledWith(
    expect.objectContaining({ rangeStart: "2026-12-21", timezone: "America/Los_Angeles" }),
  ));
  expect(screen.getByRole("button", { name: "Calendar today", pressed: true })).toBeVisible();
});

it("uses the displayed class layout when a saved view cannot switch layouts", async () => {
  setDeviceTimezone("America/Los_Angeles");
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  renderWithProviders(<ToolbarViewsProvider value={{
    userId: null, persistedViews: [calendarToday], seedViews: async () => {}, save: async () => calendarToday,
  }}>
    <ClassSessionsTab classData={{ id: "class-1" } as Tables<"classes">} />
  </ToolbarViewsProvider>);
  await user.click(screen.getByRole("button", { name: "Calendar today" }));
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenLastCalledWith(
    expect.objectContaining({ classId: "class-1", rangeStart: "2026-12-21", timezone: undefined }),
  ));
  await user.click(screen.getByRole("button", { name: "Display options" }));
  expect(screen.getByRole("button", { name: "Table", pressed: true })).toBeVisible();
  expect(screen.getByRole("button", { name: "Calendar today", pressed: true })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Display options" }));
  await user.click(screen.getByRole("button", { name: "Calendar today" }));
  expect(screen.getByRole("button", { name: "Calendar today", pressed: true })).toBeVisible();
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenLastCalledWith(
    expect.objectContaining({ classId: "class-1", rangeStart: "2026-12-21", timezone: undefined }),
  ));
});

it("retains an absolute bound alongside a relative bound when the timezone changes", () => {
  const filters = {
    from: ["2026-12-01"], to: ["2026-12-20"],
    date__relative: [{ fromKey: "from", toKey: "to", token: "$YESTERDAY$", operator: "on_or_before" }],
    type: ["CLASS"],
  };
  expect(resolveSessionRelativeDates(filters, "Australia/Adelaide")).toEqual({
    ...filters, to: ["2026-12-21"],
  });
  expect(resolveSessionRelativeDates(filters, "America/Los_Angeles")).toBe(filters);
});

it("keeps absolute dates and the selected view across layout changes", async () => {
  setDeviceTimezone("America/Los_Angeles");
  const absolute = {
    ...calendarToday, id: "absolute", name: "Absolute dates",
    config: { $display: [{
      ...calendarToday.config.$display[0], layout: "table",
      filters: { from: ["2026-12-19"], to: ["2026-12-24"] },
    }] },
  };
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  renderWithProviders(<Attendance initialMode="table" views={[absolute]} />);
  await user.click(screen.getByRole("button", { name: "Absolute dates" }));
  await user.click(screen.getByRole("button", { name: "Display options" }));
  await user.click(within(screen.getByLabelText("View layout")).getByRole("button", { name: "Calendar" }));
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ rangeEnd: "2026-12-24", timezone: "Australia/Adelaide" }),
  ));
  expect(screen.getByRole("button", { name: "Absolute dates", pressed: false })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Table" }));
  await waitFor(() => {
    const keys = testQueryClient.getQueryCache().findAll({ queryKey: ["sessions", "withDetails"], type: "active" })
      .map((query) => query.queryKey);
    expect(keys).toContainEqual(expect.arrayContaining(["2026-12-19", "2026-12-24"]));
  });
  expect(screen.getByRole("button", { name: "Absolute dates", pressed: true })).toBeVisible();
});

it("refreshes legacy relative tokens on a layout change", async () => {
  setDeviceTimezone("America/Los_Angeles");
  const legacy = { ...savedPast, id: "legacy-relative", name: "Legacy relative",
    config: { to: ["$YESTERDAY$"] } };
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  renderWithProviders(<Attendance initialMode="table" views={[legacy]} />);
  await user.click(screen.getByRole("button", { name: "Legacy relative" }));
  await user.click(screen.getByRole("button", { name: "Display options" }));
  await user.click(screen.getByRole("button", { name: "Calendar" }));
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ rangeEnd: "2026-12-21", timezone: "Australia/Adelaide" }),
  ));
  expect(screen.getByRole("button", { name: "Legacy relative", pressed: true })).toBeVisible();
});

it("passes the displayed layout to badges for layoutless saved views", () => {
  const settings = { ...savedPast.config.$display[0] };
  delete (settings as Partial<typeof settings>).layout;
  const view = { ...savedPast, config: { $display: [settings], $show_badge: [true] } };
  renderWithProviders(<ToolbarViewsProvider value={{
    userId: null, persistedViews: [view], seedViews: async () => {}, save: async () => view,
    ViewBadge: ({ view: badgeView, layout }) => badgeView.id === view.id
      ? <span data-testid="badge-layout">{layout}</span> : null,
  }}>
    <SessionsTable studentId="student-1" attendanceView="student" skipUrlSync renderMode="calendar"
      toolbarView={{ value: "calendar", options: [], onChange: () => {}, onPresetApply: () => {} }} />
  </ToolbarViewsProvider>);
  expect(screen.getByTestId("badge-layout")).toHaveTextContent("calendar");
});

it("counts layoutless saved views using the displayed layout", async () => {
  setDeviceTimezone("America/Los_Angeles");
  const settings = { ...savedPast.config.$display[0] };
  delete (settings as Partial<typeof settings>).layout;
  const view = { ...savedPast, config: { $display: [settings] } };
  renderWithProviders(<ConfiguredViewCount view={view} layout="calendar" />);
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ rangeEnd: "2026-12-21", timezone: "Australia/Adelaide" }),
  ));
});

const globalTableView = {
  ...savedPast, id: "global-past", name: "Historical window",
  config: { $display: [{
    version: 1, layout: "table", sortBy: "start_at", sortDirection: "desc", groupBy: null,
    visibleColumns: ["date", "time", "class", "staff", "students", "tutor_log"],
    filters: {
      from: ["2026-12-01"], to: ["$YESTERDAY$"],
      date__relative: [{ fromKey: "from", toKey: "to", token: "$YESTERDAY$", operator: "on_or_before" }],
    },
  }] },
};

const globalUpperBoundView = {
  ...globalTableView, id: "global-upper", name: "Bounded window",
  config: { $display: [{
    ...globalTableView.config.$display[0],
    filters: {
      from: ["$YESTERDAY$"], to: ["2026-12-25"],
      date__relative: [{ fromKey: "from", toKey: "to", token: "$YESTERDAY$", operator: "on_or_after" }],
    },
  }] },
};

const globalCalendarView = {
  ...globalTableView, id: "global-calendar", name: "Calendar window",
  config: { $display: [{ ...globalTableView.config.$display[0], layout: "calendar" }] },
};

const globalLegacyView = {
  ...globalTableView, id: "global-legacy", name: "Legacy window",
  config: { to: ["$YESTERDAY$"] },
};

const globalAbsoluteView = {
  ...globalLegacyView, id: "global-absolute", name: "Absolute window",
  config: { to: ["2026-12-20"] },
};

const globalLegacyMixedView = {
  ...globalLegacyView, id: "global-legacy-mixed", name: "Legacy mixed window",
  config: { from: ["2026-12-01"], to: ["$YESTERDAY$"] },
};

function GlobalSessions() {
  const [view, setView] = useAdminPageViewParam(["table", "calendar"] as const, "calendar");
  testQueryClient = useQueryClient();
  return <ToolbarViewsProvider value={{
    userId: null, persistedViews: [globalTableView, globalUpperBoundView, globalCalendarView, globalLegacyView, globalAbsoluteView, globalLegacyMixedView], seedViews: async () => {}, save: async () => globalTableView,
  }}>
    <SessionsTable renderMode={view} applySavedViewLayout urlBackedLayout toolbarView={{
      value: view, options: [{ value: "table", label: "Table" }, { value: "calendar", label: "Calendar" }],
      onChange: (next) => { if (next === "table" || next === "calendar") setView(next); },
    }} />
  </ToolbarViewsProvider>;
}

function globalCalendarPreset() {
  return screen.getAllByRole("button", { name: "Calendar" })
    .find((button) => button.getAttribute("data-saved-view-id") === "builtin:sessions:calendar")!;
}

it("keeps legacy relative intent in the URL across reload and external navigation", async () => {
  setDeviceTimezone("America/Los_Angeles");
  mockUrlBacked = true;
  mockUrl = "/sessions?view=table";
  mockHistory = [mockUrl];
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  const first = renderWithProviders(<GlobalSessions />);
  await user.click(screen.getByRole("button", { name: "Legacy window" }));
  await waitFor(() => expect(new URL(mockUrl, "http://localhost").searchParams.get("to")).toBe("$YESTERDAY$"));
  first.unmount();
  jest.setSystemTime(new Date("2026-12-22T22:00:00Z"));
  const mounted = renderWithProviders(<GlobalSessions />);
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenLastCalledWith(
    expect.objectContaining({ rangeEnd: "2026-12-21", timezone: undefined }),
  ));
  const external = "/sessions?view=calendar&from=2026-12-10&to=2026-12-12";
  mockCalendarTimezone = "America/Los_Angeles";
  act(() => { mockNavigate(external); mounted.rerender(<GlobalSessions />); });
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ rangeStart: "2026-12-10", rangeEnd: "2026-12-12", timezone: "America/Los_Angeles" }),
  ));
  expect(mockUrl).toBe(external);
});

it("pushes both manual layouts and restores their filters through history", async () => {
  setDeviceTimezone("America/Los_Angeles");
  mockUrlBacked = true;
  mockUrl = "/sessions?view=table";
  mockHistory = [mockUrl];
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  renderWithProviders(<GlobalSessions />);
  await user.click(screen.getByRole("button", { name: "Calendar window" }));
  const savedUrl = mockUrl;
  await user.click(screen.getByRole("button", { name: "Display options" }));
  const layout = within(screen.getByLabelText("View layout"));
  await user.click(layout.getByRole("button", { name: "Table" }));
  const tableUrl = mockUrl;
  await user.click(layout.getByRole("button", { name: "Calendar" }));
  expect(mockHistory.slice(-3).map((url) => new URL(url, "http://localhost").searchParams.get("view")))
    .toEqual(["calendar", "table", "calendar"]);
  act(() => mockNavigate(tableUrl));
  await waitFor(() => expect(layout.getByRole("button", { name: "Table" })).toHaveAttribute("aria-pressed", "true"));
  act(() => mockNavigate(savedUrl));
  await waitFor(() => expect(layout.getByRole("button", { name: "Calendar" })).toHaveAttribute("aria-pressed", "true"));
  expect(new URL(mockUrl, "http://localhost").searchParams.get("from")).toBe("2026-12-01");
  expect(new URL(mockUrl, "http://localhost").searchParams.get("to")).toBe("2026-12-21");
});

it("keeps an explicitly saved date absolute even when it matches the previous relative date", async () => {
  setDeviceTimezone("America/Los_Angeles");
  mockUrlBacked = true;
  mockUrl = "/sessions?view=table";
  mockHistory = [mockUrl];
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  renderWithProviders(<GlobalSessions />);
  await user.click(screen.getByRole("button", { name: "Legacy window" }));
  expect(new URL(mockUrl, "http://localhost").searchParams.get("to")).toBe("$YESTERDAY$");
  await user.click(screen.getByRole("button", { name: "Absolute window" }));
  expect(new URL(mockUrl, "http://localhost").searchParams.get("to")).toBe("2026-12-20");
  await user.click(screen.getByRole("button", { name: "Display options" }));
  await user.click(within(screen.getByLabelText("View layout")).getByRole("button", { name: "Calendar" }));
  expect(new URL(mockUrl, "http://localhost").searchParams.get("to")).toBe("2026-12-20");
});

it.each([
  ["America/Los_Angeles", "2026-12-20", "Sunday, 20 December 2026"],
  ["Australia/Adelaide", "2026-12-21", "Monday, 21 December 2026"],
])("keeps manual dates absolute after reload and layout changes in %s", async (device, cutoff, dayLabel) => {
  setDeviceTimezone(device);
  mockUrlBacked = true;
  mockUrl = "/sessions?view=table";
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  const first = renderWithProviders(<GlobalSessions />);
  await user.click(screen.getByRole("button", { name: "Legacy mixed window" }));
  expect(new URL(mockUrl, "http://localhost").searchParams.get("to")).toBe("$YESTERDAY$");
  await user.click(screen.getByRole("button", { name: "Display options" }));
  await user.click(screen.getByRole("button", { name: "Change end date for Date" }));
  await user.click(await screen.findByRole("button", { name: dayLabel }));
  await waitFor(() => expect(new URL(mockUrl, "http://localhost").searchParams.get("to")).toBe(cutoff));
  first.unmount();
  jest.setSystemTime(new Date("2026-12-22T22:00:00Z"));
  renderWithProviders(<GlobalSessions />);
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenLastCalledWith(
    expect.objectContaining({ rangeStart: "2026-12-01", rangeEnd: cutoff }),
  ));
  if (!screen.queryByLabelText("View layout")) await user.click(screen.getByRole("button", { name: "Display options" }));
  await user.click(within(screen.getByLabelText("View layout")).getByRole("button", { name: "Calendar" }));
  await waitFor(() => {
    const params = new URL(mockUrl, "http://localhost").searchParams;
    expect(params.get("view")).toBe("calendar");
    expect(params.get("to")).toBe(cutoff);
  });
});

it("makes the unchanged relative endpoint absolute when the other date is edited", async () => {
  setDeviceTimezone("America/Los_Angeles");
  mockUrlBacked = true;
  mockUrl = "/sessions?view=table";
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  const first = renderWithProviders(<GlobalSessions />);
  await user.click(screen.getByRole("button", { name: "Legacy mixed window" }));
  await user.click(screen.getByRole("button", { name: "Display options" }));
  await user.click(screen.getByRole("button", { name: "Change start date for Date" }));
  await user.click(await screen.findByRole("button", { name: "Wednesday, 2 December 2026" }));
  await waitFor(() => {
    const params = new URL(mockUrl, "http://localhost").searchParams;
    expect(params.get("from")).toBe("2026-12-02");
    expect(params.get("to")).toBe("2026-12-20");
  });
  first.unmount();
  jest.setSystemTime(new Date("2026-12-22T22:00:00Z"));
  renderWithProviders(<GlobalSessions />);
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenLastCalledWith(
    expect.objectContaining({ rangeStart: "2026-12-02", rangeEnd: "2026-12-20" }),
  ));
  if (!screen.queryByLabelText("View layout")) await user.click(screen.getByRole("button", { name: "Display options" }));
  await user.click(within(screen.getByLabelText("View layout")).getByRole("button", { name: "Calendar" }));
  await waitFor(() => {
    const params = new URL(mockUrl, "http://localhost").searchParams;
    expect(params.get("view")).toBe("calendar");
    expect(params.get("from")).toBe("2026-12-02");
    expect(params.get("to")).toBe("2026-12-20");
  });
});

it.each([
  ["America/Los_Angeles", "2026-12-20"],
  ["Australia/Adelaide", "2026-12-21"],
])("switches URL-backed global saved layouts and retains mixed bounds in %s", async (device, cutoff) => {
  setDeviceTimezone(device);
  mockUrlBacked = true;
  mockUrl = "/sessions?view=table";
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  renderWithProviders(<GlobalSessions />);
  await user.click(globalCalendarPreset());
  await waitFor(() => expect(new URL(mockUrl, "http://localhost").searchParams.get("view")).toBe("calendar"));
  expect(globalCalendarPreset()).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "Historical window" }));
  await waitFor(() => expect(new URL(mockUrl, "http://localhost").searchParams.get("view")).toBe("table"));
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ rangeStart: "2026-12-01", rangeEnd: cutoff, timezone: undefined }),
  ));
  expect(screen.getByRole("button", { name: "Historical window", pressed: true })).toBeVisible();
  await user.click(globalCalendarPreset());
  await waitFor(() => expect(new URL(mockUrl, "http://localhost").searchParams.get("view")).toBe("calendar"));
  expect(globalCalendarPreset()).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "Bounded window" }));
  await waitFor(() => expect(new URL(mockUrl, "http://localhost").searchParams.get("view")).toBe("table"));
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ rangeStart: cutoff, rangeEnd: "2026-12-25", timezone: undefined }),
  ));
  expect(screen.getByRole("button", { name: "Bounded window", pressed: true })).toBeVisible();
});

it.each([
  ["America/Los_Angeles", "Australia/Adelaide", "2026-12-20", "2026-12-21"],
  ["Australia/Adelaide", "America/Los_Angeles", "2026-12-21", "2026-12-20"],
])("switches the global layout manually and reapplies a custom view in %s", async (device, calendar, tableDay, calendarDay) => {
  setDeviceTimezone(device);
  mockCalendarTimezone = calendar;
  mockUrlBacked = true;
  mockUrl = "/sessions?view=table";
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  renderWithProviders(<GlobalSessions />);
  await user.click(screen.getByRole("button", { name: "Calendar window" }));
  await waitFor(() => {
    const params = new URL(mockUrl, "http://localhost").searchParams;
    expect(params.get("view")).toBe("calendar");
    expect(params.get("from")).toBe("2026-12-01");
    expect(params.get("to")).toBe(calendarDay);
  });
  await user.click(screen.getByRole("button", { name: "Display options" }));
  await user.click(within(screen.getByLabelText("View layout")).getByRole("button", { name: "Table" }));
  await waitFor(() => {
    const params = new URL(mockUrl, "http://localhost").searchParams;
    expect(params.get("view")).toBe("table");
    expect(params.get("from")).toBe("2026-12-01");
    expect(params.get("to")).toBe(tableDay);
  });
  expect(screen.getByRole("button", { name: "Calendar window", pressed: false })).toBeVisible();
  await user.click(within(screen.getByLabelText("View layout")).getByRole("button", { name: "Calendar" }));
  await waitFor(() => expect(new URL(mockUrl, "http://localhost").searchParams.get("view")).toBe("calendar"));
  await user.click(within(screen.getByLabelText("View layout")).getByRole("button", { name: "Table" }));
  await waitFor(() => expect(new URL(mockUrl, "http://localhost").searchParams.get("view")).toBe("table"));
  await user.click(screen.getByRole("button", { name: "Calendar window" }));
  await waitFor(() => {
    const params = new URL(mockUrl, "http://localhost").searchParams;
    expect(params.get("view")).toBe("calendar");
    expect(params.get("from")).toBe("2026-12-01");
    expect(params.get("to")).toBe(calendarDay);
  });
  expect(screen.getByRole("button", { name: "Calendar window", pressed: true })).toBeVisible();
  await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
    expect.objectContaining({ rangeStart: "2026-12-01", rangeEnd: "2026-12-06", timezone: calendar }),
  ));
  await user.click(screen.getByRole("button", { name: "Calendar window" }));
  expect(screen.getByRole("button", { name: "Calendar window", pressed: true })).toBeVisible();
  expect(new URL(mockUrl, "http://localhost").searchParams.get("view")).toBe("calendar");
});
