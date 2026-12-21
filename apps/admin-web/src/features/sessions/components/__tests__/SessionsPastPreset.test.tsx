import * as React from "react";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/shared/test-utils";
import { ToolbarViewsProvider } from "@altitutor/ui";
import { SessionsTable } from "../SessionsTable";
import { sessionsApi } from "../../api/sessions";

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

it("uses the table's displayed day for the saved Past cutoff when switching from calendar", async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date("2026-12-21T22:00:00Z"));
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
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
  function Attendance() {
    const [mode, setMode] = React.useState<"calendar" | "table">("calendar");
    return <SessionsTable studentId="student-1" attendanceView="student" skipUrlSync
      renderMode={mode} toolbarView={{
        value: mode,
        options: [{ value: "table", label: "Table" }, { value: "calendar", label: "Calendar" }],
        onChange: (value) => setMode(value as "calendar" | "table"),
        onPresetApply: (settings) => {
          if (settings.layout === "table" || settings.layout === "calendar") setMode(settings.layout);
        },
      }} />;
  }
  try {
    renderWithProviders(
      <ToolbarViewsProvider value={{
        userId: null, persistedViews: [savedPast],
        seedViews: async () => {}, save: async () => savedPast,
      }}>
        <Attendance />
      </ToolbarViewsProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Upcoming" }));
    expect(screen.getByRole("button", { name: "Past" })).toHaveAttribute("data-saved-view-id", "saved-past");
    await user.click(screen.getByRole("button", { name: "Past" }));
    const yesterday = new Date(2026, 11, 20, 23, 59, 59, 999);
    const date = [yesterday.getFullYear(), String(yesterday.getMonth() + 1).padStart(2, "0"),
      String(yesterday.getDate()).padStart(2, "0")].join("-");
    await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenCalledWith(
      expect.objectContaining({ studentId: "student-1", rangeEnd: date, ascending: false }),
    ));
    expect(screen.getByRole("button", { name: "Past", pressed: true })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "All sessions" }));
    await waitFor(() => expect(sessionsApi.getAllSessionsWithDetails).toHaveBeenLastCalledWith(
      expect.objectContaining({ studentId: "student-1", rangeEnd: undefined, ascending: true }),
    ));
  } finally {
    jest.useRealTimers();
  }
});
