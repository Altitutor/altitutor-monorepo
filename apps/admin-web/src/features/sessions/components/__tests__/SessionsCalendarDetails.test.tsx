import type { ReactNode } from "react";
import type { RenderOptions } from "@testing-library/react";
import { ToastProvider } from "@altitutor/ui";
import { QuickActionsProvider } from "@/shared/contexts/QuickActionsContext";
import { fireEvent, render as rtlRender, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Tables } from "@altitutor/shared";
import { SessionsCalendarView } from "../SessionsCalendarView";

jest.mock("../../hooks/useInterviewRoundEvents", () => ({
  useInterviewRoundEvents: () => ({ data: [], isPending: false }),
}));
function render(ui: ReactNode, options?: RenderOptions) { return rtlRender(<ToastProvider><QuickActionsProvider>{ui}</QuickActionsProvider></ToastProvider>, options); }

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
it("shows the shared subject preview for a session without a class and omits day/week controls", async () => {
  const client = new QueryClient();
  client.setQueryData(["entity-reference", "session", "11111111-1111-4111-8111-111111111111"], { title: "Private lesson", fields: [{ label: "Subject", value: "Biology" }], people: [], logged: false });
  render(
    <QueryClientProvider client={client}>
      <SessionsCalendarView
        initialDate="2026-10-22"
        source={{
          sessions: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              long_name: "Private lesson",
              type: "DRAFTING",
              subject_id: "bio",
              class_id: null,
              start_at: "2026-10-22T06:30:00Z",
              end_at: "2026-10-22T07:30:00Z",
            } as Tables<"sessions">,
          ],
          classesById: {},
          subjectsById: {
            bio: {
              id: "bio",
              long_name: "Biology",
              color: "#336699",
            } as Tables<"subjects">,
          },
          sessionStudents: {},
          sessionStaff: {},
          tutorLogs: {},
        }}
      />
    </QueryClientProvider>,
  );
  expect(screen.queryByText("1 day")).not.toBeInTheDocument();
  expect(screen.queryByText("1 week")).not.toBeInTheDocument();
  await userEvent.hover(screen.getByLabelText("Private lesson details"));
  const details = within(
    await screen.findByRole("dialog", { name: "Private lesson details" }),
  );
  expect(details.getByText("Biology")).toBeVisible();
  client.clear();
});

it("updates an unsaved meeting preview across midnight and calendar navigation", async () => {
  const client = new QueryClient();
  const source = {
    sessions: [],
    classesById: {},
    subjectsById: {},
    sessionStudents: {},
    sessionStaff: {},
    tutorLogs: {},
  };
  const view = (startAt: string, endAt: string) => (
    <QueryClientProvider client={client}>
      <SessionsCalendarView
        initialDate="2026-11-02"
        source={source}
        expandToSessions
        preview={{ title: "Check-in", startAt, endAt }}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(
    view("2026-11-01T22:30:00Z", "2026-11-01T23:30:00Z"),
  );
  expect(
    screen.getByRole("note", { name: "Preview: Check-in" }),
  ).toHaveTextContent("9:00 – 10:00 am");
  rerender(view("2026-11-02T13:00:00Z", "2026-11-02T14:00:00Z"));
  expect(
    screen.getAllByRole("note", { name: "Preview: Check-in" }),
  ).toHaveLength(2);
  await userEvent.click(screen.getByRole("button", { name: "Next week" }));
  expect(
    screen.queryByRole("note", { name: "Preview: Check-in" }),
  ).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Previous week" }));
  expect(
    screen.getAllByRole("note", { name: "Preview: Check-in" }),
  ).toHaveLength(2);
  client.clear();
});

it("expands the default hours and dims the student’s session without hiding its roster", () => {
  const client = new QueryClient();
  const session = (id: string, start: string, end: string) => ({
    id, long_name: id, type: "CLASS", start_at: start, end_at: end,
  } as Tables<"sessions">);
  const absent = {
    id: "alice", first_name: "Alice", last_name: "Williams", planned_absence: true,
  } as Tables<"students"> & { planned_absence: boolean };
  const peer = { id: "bob", first_name: "Bob", last_name: "Taylor" } as Tables<"students">;
  const tutor = { id: "jo", first_name: "Jo", last_name: "Chan" } as Tables<"staff">;

  render(
    <QueryClientProvider client={client}>
      <SessionsCalendarView
        initialDate="2026-11-03"
        focusedStudentId={absent.id}
        source={{
          sessions: [
            session("Early class", "2026-11-02T22:00:00Z", "2026-11-02T23:00:00Z"),
            session("Late class", "2026-11-03T10:30:00Z", "2026-11-03T11:00:00Z"),
          ],
          classesById: {},
          subjectsById: {},
          sessionStudents: { "Early class": [absent, peer] },
          sessionStaff: { "Early class": [tutor] },
          tutorLogs: {},
        }}
      />
    </QueryClientProvider>,
  );

  expect(screen.getByText("8 AM")).toBeVisible();
  expect(screen.getByText("9 PM")).toBeVisible();
  const card = screen.getByLabelText("Early class details");
  expect(card.closest(".absolute")).toHaveClass("opacity-50");
  expect(within(card).getByText("Alice Williams")).toHaveClass("opacity-50");
  expect(within(card).getByText("Bob Taylor")).toBeVisible();
  expect(within(card).getByText("Jo Chan")).toBeVisible();
  client.clear();
});

it("shows meeting participants on the calendar card like a class", () => {
  const client = new QueryClient();
  const student = { id: "student", first_name: "Alice", last_name: "Williams" } as Tables<"students">;
  const tutor = { id: "tutor", first_name: "Jo", last_name: "Chan" } as Tables<"staff">;
  render(<QueryClientProvider client={client}><SessionsCalendarView initialDate="2026-11-03" source={{
    sessions: [{ id: "meeting", long_name: "Check-in", type: "CHECK_IN", start_at: "2026-11-03T00:00:00Z", end_at: "2026-11-03T01:00:00Z" } as Tables<"sessions">],
    classesById: {}, subjectsById: {}, sessionStudents: { meeting: [student] }, sessionStaff: { meeting: [tutor] }, tutorLogs: {},
  }} /></QueryClientProvider>);
  const card = screen.getByLabelText("Check-in details");
  expect(within(card).getByText(/Alice Williams|AW/)).toBeVisible();
  expect(within(card).getByText(/Jo Chan|JC/)).toBeVisible();
  client.clear();
});

it("shows a subject's long title when it fits and its short title when it does not", () => {
  const client = new QueryClient();
  const width = jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
  const textWidth = jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(150);
  const subject = { id: 'math', name: 'Mathematical Methods', long_name: 'SACE 12 Mathematical Methods', short_name: '12MATH' } as Tables<'subjects'>;
  const view = (id: string) => <QueryClientProvider client={client}><SessionsCalendarView initialDate="2026-11-03" source={{
    sessions: [{ id, type: 'CLASS', subject_id: 'math', start_at: '2026-11-03T00:00:00Z', end_at: '2026-11-03T01:00:00Z' } as Tables<'sessions'>],
    classesById: {}, subjectsById: { math: subject }, sessionStudents: {}, sessionStaff: {}, tutorLogs: {},
  }} /></QueryClientProvider>;
  const { unmount } = render(view('wide'));
  expect(screen.getByTitle('SACE 12 Mathematical Methods').lastChild).toHaveTextContent('SACE 12 Mathematical Methods');
  unmount();
  textWidth.mockReturnValue(250);
  render(view('narrow'));
  expect(screen.getByTitle('SACE 12 Mathematical Methods').lastChild).toHaveTextContent('12MATH');
  width.mockRestore();
  textWidth.mockRestore();
  client.clear();
});

it('zooms the calendar and resets on double click', async () => {
  const client = new QueryClient();
  render(<QueryClientProvider client={client}><SessionsCalendarView initialDate="2026-11-03" source={{ sessions: [], classesById: {}, subjectsById: {}, sessionStudents: {}, sessionStaff: {}, tutorLogs: {} }} /></QueryClientProvider>);
  const zoom = screen.getByRole('slider', { name: 'Calendar vertical zoom' });
  expect(zoom).toHaveValue('144');
  expect(screen.getByText('9 AM')).toHaveStyle({ height: '144px' });
  fireEvent.change(zoom, { target: { value: '150' } });
  expect(zoom).toHaveValue('150');
  expect(screen.getByText('9 AM')).toHaveStyle({ height: '150px' });
  await userEvent.dblClick(zoom);
  expect(zoom).toHaveValue('144');
  client.clear();
});
