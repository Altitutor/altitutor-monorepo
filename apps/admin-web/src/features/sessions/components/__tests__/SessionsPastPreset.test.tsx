import * as React from "react";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/shared/test-utils";
import type { SavedView } from "@altitutor/shared";
import { ToolbarViewsProvider } from "@altitutor/ui";
import { ConfiguredViewCount } from "@/features/quick-filters/components/configured-view-count";
import { SessionsTable } from "../SessionsTable";
import { sessionsApi } from "../../api/sessions";

let mockCalendarTimezone = "Australia/Adelaide";
const mockCalendarPreferenceRequests = jest.fn();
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
  useRouter: () => ({ replace: jest.fn(), push: jest.fn() }),
  usePathname: () => "/sessions",
  useSearchParams: () => new URLSearchParams(),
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
  const [mode, setMode] = React.useState<"calendar" | "table">(initialMode);
  return <ToolbarViewsProvider value={{
    userId: null, persistedViews: views,
    seedViews: async () => {}, save: async () => savedPast,
  }}>
    <SessionsTable studentId="student-1" attendanceView="student" skipUrlSync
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
