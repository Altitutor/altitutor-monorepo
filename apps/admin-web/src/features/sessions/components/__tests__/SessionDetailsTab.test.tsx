import React from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SessionDetailsTab } from '../SessionDetailsTab';
import { renderWithProviders } from '@/shared/test-utils';
import type { Tables } from '@altitutor/shared';
import type { SessionDetailsSession } from '../../types';
import { staffApi } from '@/features/staff/api/staff';
import { studentsApi } from '@/features/students/api/students';

jest.mock('@/features/staff/api/staff', () => ({
  staffApi: { listMinimal: jest.fn(), searchForAbsence: jest.fn() },
}));
jest.mock('@/features/students/api/students', () => ({
  studentsApi: { listMinimal: jest.fn() },
}));

jest.mock('@altitutor/ui/hooks/use-calendar-timezone', () => ({
  ...jest.requireActual('@altitutor/ui/hooks/use-calendar-timezone'),
  useCalendarTimezones: () => ({
    ready: true,
    timezone: 'Australia/Adelaide',
    venueTimezone: 'Australia/Adelaide',
  }),
}));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = jest.fn();
});

function renderComponent(overrides: Partial<React.ComponentProps<typeof SessionDetailsTab>> = {}) {
  const onAddStudentToSession = jest.fn();
  const onAddStaffToSession = jest.fn();
  const onRemoveStudentFromSession = jest.fn();
  const onRemoveStaffFromSession = jest.fn();
  const onUndoLogAbsenceStudent = jest.fn();
  const onUndoLogAbsenceStaff = jest.fn();

  const result = renderWithProviders(
    <SessionDetailsTab
      session={
        {
          id: 'session-1',
          type: 'CLASS',
          start_at: '2026-01-01T00:00:00.000Z',
          end_at: '2026-01-01T01:00:00.000Z',
          class_id: 'class-1',
          class: {
            id: 'class-1',
            day_of_week: 1,
            start_time: '15:00',
            end_time: '16:00',
            subject: { id: 'subject-1', name: 'Math', long_name: 'Mathematics', short_name: 'MATH' },
          },
        } as SessionDetailsSession
      }
      studentsData={[
        {
          student: { id: 'student-extra', first_name: 'Extra', last_name: 'Student' } as Tables<'students'>,
          sessionsStudentsId: 'ss-extra',
          rescheduledSessionsStudentsId: null,
          plannedStatus: 'attending-extra',
          actualStatus: 'not-logged',
          rescheduledDate: '',
          absenceTreatment: null,
          absenceTreatmentRecordedDate: '',
          invoiceStatus: null,
          plannedAbsence: false,
          hasInvoiceItems: false,
        },
        {
          student: { id: 'student-normal', first_name: 'Normal', last_name: 'Student' } as Tables<'students'>,
          sessionsStudentsId: 'ss-normal',
          rescheduledSessionsStudentsId: null,
          plannedStatus: 'attending',
          actualStatus: 'not-logged',
          rescheduledDate: '',
          absenceTreatment: null,
          absenceTreatmentRecordedDate: '',
          invoiceStatus: null,
          plannedAbsence: false,
          hasInvoiceItems: false,
        },
      ]}
      staffData={[
        {
          staff: { id: 'staff-1', first_name: 'Staff', last_name: 'Member' } as Tables<'staff'>,
          sessionsStaffId: 'sf-1',
          swappedSessionsStaffId: null,
          plannedStatus: 'attending',
          actualStatus: 'not-logged',
          swappedStaffName: '',
          swappedStaffId: '',
          submittedTutorLog: false,
          plannedAbsence: false,
        },
      ]}
      existingStudentIds={['student-extra', 'student-normal']}
      existingStaffIds={['staff-1']}
      tutorLog={null}
      allTopics={[]}
      sessionId="session-1"
      isSessionInPast={false}
      currentStaff={null}
      onOpenSession={jest.fn()}
      onOpenStudent={jest.fn()}
      onOpenStaff={jest.fn()}
      onOpenParent={jest.fn()}
      onOpenClass={jest.fn()}
      onMessageStudent={jest.fn()}
      onMessageStaff={jest.fn()}
      onOpenTopic={jest.fn()}
      onOpenFile={jest.fn()}
      onLogAbsenceStudent={jest.fn()}
      onLogAbsenceStaff={jest.fn()}
      onUndoLogAbsenceStudent={onUndoLogAbsenceStudent}
      onUndoLogAbsenceStaff={onUndoLogAbsenceStaff}
      onAddStudentToSession={onAddStudentToSession}
      onAddStaffToSession={onAddStaffToSession}
      onRemoveStudentFromSession={onRemoveStudentFromSession}
      onRemoveStaffFromSession={onRemoveStaffFromSession}
      {...overrides}
    />
  );

  return {
    ...result,
    onAddStudentToSession,
    onAddStaffToSession,
    onRemoveStudentFromSession,
    onRemoveStaffFromSession,
    onUndoLogAbsenceStudent,
    onUndoLogAbsenceStaff,
  };
}

describe('SessionDetailsTab', () => {
  it("routes Shift-clicked student and Message actions to the workspace", async () => {
    const onMessageStudent = jest.fn();
    renderComponent({ onMessageStudent });
    const student = screen.getByRole("button", { name: "Normal Student" });
    expect(student).toHaveAttribute("data-pane-href", "/students/student-normal");
    const row = student.closest("tr")!;
    await userEvent.click(within(row).getByRole("button", { name: "" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Message" }), { shiftKey: true });
    expect(onMessageStudent).toHaveBeenCalledWith("student-normal", true);
  });

  it('keeps the Subject available when editing a Drafting session', async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    const { container } = renderComponent({
      isEditing: true,
      onSubmit,
      studentsData: [],
      staffData: [],
      session: {
        id: 'drafting-session-1',
        type: 'DRAFTING',
        start_at: '2026-01-01T00:00:00.000Z',
        end_at: '2026-01-01T01:00:00.000Z',
        class_id: null,
        subject_id: 'subject-1',
        subject: { id: 'subject-1', name: 'Math', long_name: 'Mathematics', short_name: 'MATH' },
      } as SessionDetailsSession,
    });

    expect(screen.getByText('Subject')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Subject' })).toHaveTextContent('Mathematics');
    expect(screen.queryByText('Class')).not.toBeInTheDocument();

    const form = container.querySelector('#session-edit-form');
    expect(form).not.toBeNull();
    fireEvent.submit(form!);

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
        type: 'DRAFTING',
        subjectId: 'subject-1',
        classId: null,
      }));
    });
  });

  it('shows the Subject when viewing a Drafting session', () => {
    renderComponent({
      studentsData: [],
      staffData: [],
      session: {
        id: 'drafting-session-1',
        type: 'DRAFTING',
        start_at: '2026-01-01T00:00:00.000Z',
        end_at: '2026-01-01T01:00:00.000Z',
        class_id: null,
        subject_id: 'subject-1',
        subject: { id: 'subject-1', name: 'Math', long_name: 'Mathematics', short_name: 'MATH' },
      } as SessionDetailsSession,
    });

    expect(screen.getByText('Mathematics')).toBeInTheDocument();
  });

  it('adds Class Session students and trial staff through the inline picker', async () => {
    const user = userEvent.setup();
    const student = { id: 'student-trial', first_name: 'Ari', last_name: 'Fictional', status: 'TRIAL' };
    const staff = { id: 'staff-trial', first_name: 'Sam', last_name: 'Fictional', status: 'TRIAL' };
    jest.mocked(studentsApi.listMinimal).mockResolvedValue({
      students: [student, { id: 'student-normal', first_name: 'Normal', last_name: 'Student' }] as Awaited<ReturnType<typeof studentsApi.listMinimal>>['students'],
      total: 2,
    });
    jest.mocked(staffApi.listMinimal).mockResolvedValue({
      staff: [staff] as Awaited<ReturnType<typeof staffApi.listMinimal>>['staff'],
      total: 1,
    });
    const { onAddStudentToSession, onAddStaffToSession } = renderComponent();

    const studentTrigger = screen.getByRole('button', { name: 'Add to this session (student)' });
    expect(studentTrigger).toHaveTextContent('Add to this session');
    studentTrigger.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByPlaceholderText('Search students…')).toHaveFocus();
    await screen.findByRole('option', { name: 'Ari Fictional' });
    expect(screen.queryByRole('option', { name: 'Normal Student' })).not.toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(onAddStudentToSession).toHaveBeenCalledWith(student);

    await user.click(screen.getByRole('button', { name: 'Add to this session (staff)' }));
    await user.click(await screen.findByRole('option', { name: 'Sam Fictional' }));
    expect(onAddStaffToSession).toHaveBeenCalledWith(staff);
    expect(staffApi.listMinimal).toHaveBeenCalledWith(expect.objectContaining({ statuses: ['ACTIVE', 'TRIAL'] }));
  });

  it('uses the existing active staff search in Meetings', async () => {
    jest.mocked(staffApi.searchForAbsence).mockResolvedValue({ staff: [], total: 0 });
    renderComponent({ meetingMode: true });

    await userEvent.click(screen.getByRole('button', { name: 'Add staff' }));
    expect(await screen.findByText('No matches')).toBeInTheDocument();
    expect(staffApi.searchForAbsence).toHaveBeenCalledWith({ search: '', page: 0, pageSize: 20 });
  });

  it('keeps the Class Session search open to retry an unsuccessful save', async () => {
    const user = userEvent.setup();
    const staff = { id: 'staff-trial', first_name: 'Sam', last_name: 'Fictional', status: 'TRIAL' };
    jest.mocked(staffApi.listMinimal).mockResolvedValue({
      staff: [staff] as Awaited<ReturnType<typeof staffApi.listMinimal>>['staff'],
      total: 1,
    });
    let rejectSave!: (reason: Error) => void;
    const onAddStaffToSession = jest.fn().mockImplementationOnce(() => new Promise<void>((_, reject) => {
      rejectSave = reject;
    })).mockResolvedValue(undefined);
    renderComponent({ onAddStaffToSession });

    const trigger = screen.getByRole('button', { name: 'Add to this session (staff)' });
    await user.click(trigger);
    const search = screen.getByPlaceholderText('Search staff…');
    await user.type(search, 'Sam Fictional');
    await waitFor(() => expect(staffApi.listMinimal).toHaveBeenCalledWith(expect.objectContaining({
      search: 'Sam Fictional',
    })));
    await screen.findByRole('option', { name: 'Sam Fictional' });
    await user.keyboard('{Enter}{Enter}');
    expect(onAddStaffToSession).toHaveBeenCalledTimes(1);
    expect(search).toHaveFocus();
    rejectSave(new Error('Save failed'));
    await waitFor(() => expect(screen.getByRole('option', { name: 'Sam Fictional' })).toHaveAttribute('aria-disabled', 'false'));
    expect(search).toHaveValue('Sam Fictional');
    await user.keyboard('{Enter}');
    expect(onAddStaffToSession).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('shows remove from session only for extra students', async () => {
    const user = userEvent.setup();
    renderComponent({
      staffData: [],
      studentsData: [
        {
          student: { id: 'student-extra', first_name: 'Extra', last_name: 'Student' } as Tables<'students'>,
          sessionsStudentsId: 'ss-extra',
          rescheduledSessionsStudentsId: null,
          plannedStatus: 'attending-extra-trial',
          actualStatus: 'not-logged',
          rescheduledDate: '',
          absenceTreatment: null,
          absenceTreatmentRecordedDate: '',
          invoiceStatus: null,
          plannedAbsence: false,
          hasInvoiceItems: false,
        },
      ],
    });

    const extraRow = screen.getByText('Extra Student').closest('tr');
    expect(extraRow).not.toBeNull();
    const extraRowButtons = within(extraRow as HTMLElement).getAllByRole('button');
    await user.click(extraRowButtons[extraRowButtons.length - 1]);
    expect(await screen.findByText('Remove from session')).toBeInTheDocument();
  });

  it('does not show remove from session for non-extra students', async () => {
    const user = userEvent.setup();
    renderComponent({
      staffData: [],
      studentsData: [
        {
          student: { id: 'student-normal', first_name: 'Normal', last_name: 'Student' } as Tables<'students'>,
          sessionsStudentsId: 'ss-normal',
          rescheduledSessionsStudentsId: null,
          plannedStatus: 'attending',
          actualStatus: 'not-logged',
          rescheduledDate: '',
          absenceTreatment: null,
          absenceTreatmentRecordedDate: '',
          invoiceStatus: null,
          plannedAbsence: false,
          hasInvoiceItems: false,
        },
      ],
    });

    const normalRow = screen.getByText('Normal Student').closest('tr');
    expect(normalRow).not.toBeNull();
    const normalRowButtons = within(normalRow as HTMLElement).getAllByRole('button');
    await user.click(normalRowButtons[normalRowButtons.length - 1]);
    const removeOption = await screen.findByText('Remove from session');
    expect(removeOption).toBeInTheDocument();
    expect(removeOption.closest('[role="menuitem"]')).toHaveClass('text-muted-foreground');
  });

  it('allows removing an ordinary student from a future independent session', async () => {
    const user = userEvent.setup();
    const onRemoveStudentFromSession = jest.fn();
    renderComponent({
      meetingMode: true,
      session: {
        id: 'meeting-1',
        type: 'CHECK_IN',
        status: 'ACTIVE',
        start_at: new Date(Date.now() + 86_400_000).toISOString(),
      },
      onRemoveStudentFromSession,
    });

    const row = screen.getByRole('row', { name: /Normal Student/ });
    await user.click(within(row).getAllByRole('button').at(-1)!);
    await user.click(screen.getByRole('menuitem', { name: 'Remove from session' }));
    expect(onRemoveStudentFromSession).toHaveBeenCalledWith('student-normal', 'Normal Student');
  });

  it('does not show remove from session for invoiced extra students', async () => {
    const user = userEvent.setup();
    renderComponent({
      staffData: [],
      studentsData: [
        {
          student: { id: 'student-invoiced', first_name: 'Invoiced', last_name: 'Student' } as Tables<'students'>,
          sessionsStudentsId: 'ss-invoiced',
          rescheduledSessionsStudentsId: null,
          plannedStatus: 'attending-extra',
          actualStatus: 'not-logged',
          rescheduledDate: '',
          absenceTreatment: null,
          absenceTreatmentRecordedDate: '',
          invoiceStatus: { status: 'paid' },
          plannedAbsence: false,
          hasInvoiceItems: true,
        },
      ],
    });

    const row = screen.getByText('Invoiced Student').closest('tr');
    expect(row).not.toBeNull();
    const rowButtons = within(row as HTMLElement).getAllByRole('button');
    await user.click(rowButtons[rowButtons.length - 1]);
    const removeOption = await screen.findByText('Remove from session');
    expect(removeOption).toBeInTheDocument();
    expect(removeOption.closest('[role="menuitem"]')).toHaveClass('text-muted-foreground');
  });

  it('shows remove from session for staff', async () => {
    const user = userEvent.setup();
    renderComponent();

    const staffRow = screen.getByText('Staff Member').closest('tr');
    expect(staffRow).not.toBeNull();
    const staffRowButtons = within(staffRow as HTMLElement).getAllByRole('button');
    await user.click(staffRowButtons[staffRowButtons.length - 1]);

    expect(await screen.findByText('Remove from session')).toBeInTheDocument();
  });

  it('does not show remove from session for students when session has tutor log', async () => {
    const user = userEvent.setup();
    renderComponent({
      tutorLog: {
        id: 'tlog-1',
        created_by_staff: { first_name: 'Tutor', last_name: 'Logger' },
        topics: [],
      },
      studentsData: [
        {
          student: { id: 'student-extra', first_name: 'Extra', last_name: 'Student' } as Tables<'students'>,
          sessionsStudentsId: 'ss-extra',
          plannedStatus: 'attending-extra',
          actualStatus: 'attended',
          rescheduledDate: '',
          absenceTreatment: null,
          absenceTreatmentRecordedDate: '',
          invoiceStatus: null,
          plannedAbsence: false,
          hasInvoiceItems: false,
        },
      ] as React.ComponentProps<typeof SessionDetailsTab>['studentsData'],
      staffData: [],
    });

    const studentRow = screen.getByText('Extra Student').closest('tr');
    expect(studentRow).not.toBeNull();
    const studentRowButtons = within(studentRow as HTMLElement).getAllByRole('button');
    await user.click(studentRowButtons[studentRowButtons.length - 1]);
    const removeOption = await screen.findByText('Remove from session');
    expect(removeOption).toBeInTheDocument();
    expect(removeOption.closest('[role="menuitem"]')).toHaveClass('text-muted-foreground');
  });

  it('does not show remove from session for staff when session has tutor log', async () => {
    const user = userEvent.setup();
    renderComponent({
      tutorLog: {
        id: 'tlog-1',
        created_by_staff: { first_name: 'Tutor', last_name: 'Logger' },
        topics: [],
      },
      studentsData: [],
      staffData: [
        {
          staff: { id: 'staff-1', first_name: 'Staff', last_name: 'Member' } as Tables<'staff'>,
          sessionsStaffId: 'sf-1',
          plannedStatus: 'attending',
          actualStatus: 'attended',
          swappedStaffName: '',
          swappedStaffId: '',
          submittedTutorLog: true,
          plannedAbsence: false,
        },
      ] as React.ComponentProps<typeof SessionDetailsTab>['staffData'],
    });

    const staffRow = screen.getByText('Staff Member').closest('tr');
    expect(staffRow).not.toBeNull();
    const staffRowButtons = within(staffRow as HTMLElement).getAllByRole('button');
    await user.click(staffRowButtons[staffRowButtons.length - 1]);
    const removeOption = await screen.findByText('Remove from session');
    expect(removeOption).toBeInTheDocument();
    expect(removeOption.closest('[role="menuitem"]')).toHaveClass('text-muted-foreground');
  });

  it('shows undo log absence for credited students', async () => {
    const user = userEvent.setup();
    const { onUndoLogAbsenceStudent } = renderComponent({
      staffData: [],
      studentsData: [
        {
          student: { id: 'student-credited', first_name: 'Credited', last_name: 'Student' } as Tables<'students'>,
          sessionsStudentsId: 'ss-credited',
          rescheduledSessionsStudentsId: null,
          plannedStatus: 'absent',
          absenceTreatment: 'credit',
          actualStatus: 'not-logged',
          rescheduledDate: '',
          absenceTreatmentRecordedDate: '02/01/2026',
          invoiceStatus: null,
          plannedAbsence: true,
          hasInvoiceItems: false,
        },
      ],
    });

    expect(screen.getByText('Absent')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Absence Treatment' })).toBeInTheDocument();
    expect(screen.getByText('Credit')).toBeInTheDocument();
    expect(screen.getByText('Unlogged')).toBeInTheDocument();
    expect(screen.queryByText(/Credited \(/)).not.toBeInTheDocument();
    const row = screen.getByText('Credited Student').closest('tr');
    const rowButtons = within(row as HTMLElement).getAllByRole('button');
    await user.click(rowButtons[rowButtons.length - 1]);
    await user.click(await screen.findByText('Undo Log Absence'));
    expect(onUndoLogAbsenceStudent).toHaveBeenCalledWith(expect.objectContaining({ action: 'credit' }));
  });

  it('shows undo log absence for rescheduled students', async () => {
    const user = userEvent.setup();
    const { onUndoLogAbsenceStudent } = renderComponent({
      staffData: [],
      studentsData: [
        {
          student: { id: 'student-rescheduled', first_name: 'Rescheduled', last_name: 'Student' } as Tables<'students'>,
          sessionsStudentsId: 'ss-rescheduled',
          rescheduledSessionsStudentsId: 'ss-target',
          plannedStatus: 'absent',
          absenceTreatment: 'replacement',
          actualStatus: 'not-logged',
          rescheduledDate: 'Tue 01/01 10:00',
          rescheduledSessionId: 'session-target',
          absenceTreatmentRecordedDate: '',
          invoiceStatus: null,
          plannedAbsence: true,
          hasInvoiceItems: false,
        },
      ],
    });

    expect(screen.getByText('Absent')).toBeInTheDocument();
    expect(screen.getByText('Replacement: Tue 01/01 10:00')).toBeInTheDocument();
    const row = screen.getByText('Rescheduled Student').closest('tr');
    expect(row).not.toBeNull();
    const rowButtons = within(row as HTMLElement).getAllByRole('button');
    await user.click(rowButtons[rowButtons.length - 1]);
    await user.click(await screen.findByText('Undo Log Absence'));
    expect(onUndoLogAbsenceStudent).toHaveBeenCalledWith(expect.objectContaining({ action: 'reschedule' }));
  });

  it('shows undo log absence for absent staff', async () => {
    const user = userEvent.setup();
    renderComponent({
      studentsData: [],
      staffData: [
        {
          staff: { id: 'staff-absent', first_name: 'Absent', last_name: 'Tutor' } as Tables<'staff'>,
          sessionsStaffId: 'sf-absent',
          swappedSessionsStaffId: null,
          plannedStatus: 'absent',
          actualStatus: 'not-logged',
          swappedStaffName: '',
          swappedStaffId: '',
          submittedTutorLog: false,
          plannedAbsence: true,
        },
      ],
    });

    const row = screen.getByText('Absent Tutor').closest('tr');
    expect(row).not.toBeNull();
    const rowButtons = within(row as HTMLElement).getAllByRole('button');
    await user.click(rowButtons[rowButtons.length - 1]);
    expect(await screen.findByText('Undo Log Absence')).toBeInTheDocument();
  });

  it('shows undo log absence for swapped staff', async () => {
    const user = userEvent.setup();
    renderComponent({
      studentsData: [],
      staffData: [
        {
          staff: { id: 'staff-swapped', first_name: 'Swapped', last_name: 'Tutor' } as Tables<'staff'>,
          sessionsStaffId: 'sf-swapped',
          swappedSessionsStaffId: 'sf-replacement',
          plannedStatus: 'swapped',
          actualStatus: 'not-logged',
          swappedStaffName: 'Replacement Tutor',
          swappedStaffId: 'staff-replacement',
          submittedTutorLog: false,
          plannedAbsence: true,
        },
      ],
    });

    const row = screen.getByText('Swapped Tutor').closest('tr');
    expect(row).not.toBeNull();
    const rowButtons = within(row as HTMLElement).getAllByRole('button');
    await user.click(rowButtons[rowButtons.length - 1]);
    expect(await screen.findByText('Undo Log Absence')).toBeInTheDocument();
  });

  it('does not show undo log absence for attending students', async () => {
    const user = userEvent.setup();
    renderComponent({
      staffData: [],
      studentsData: [
        {
          student: { id: 'student-attending', first_name: 'Attending', last_name: 'Student' } as Tables<'students'>,
          sessionsStudentsId: 'ss-attending',
          rescheduledSessionsStudentsId: null,
          plannedStatus: 'attending',
          actualStatus: 'not-logged',
          rescheduledDate: '',
          absenceTreatment: null,
          absenceTreatmentRecordedDate: '',
          invoiceStatus: null,
          plannedAbsence: false,
          hasInvoiceItems: false,
        },
      ],
    });

    const row = screen.getByText('Attending Student').closest('tr');
    expect(row).not.toBeNull();
    const rowButtons = within(row as HTMLElement).getAllByRole('button');
    await user.click(rowButtons[rowButtons.length - 1]);
    expect(screen.queryByText('Undo Log Absence')).not.toBeInTheDocument();
    expect(screen.getByText('Log Absence')).toBeInTheDocument();
  });

  it('for sessions without class or admin shift, hides log absence and uses a single attendance column', async () => {
    const user = userEvent.setup();
    renderComponent({
      session: {
        id: 'session-1',
        type: 'CHECK_IN',
        start_at: '2026-01-01T00:00:00.000Z',
        end_at: '2026-01-01T01:00:00.000Z',
        class_id: null,
        admin_shift_id: null,
      } as SessionDetailsSession,
      staffData: [],
      studentsData: [
        {
          student: { id: 'student-attending', first_name: 'Attending', last_name: 'Student' } as Tables<'students'>,
          sessionsStudentsId: 'ss-attending',
          rescheduledSessionsStudentsId: null,
          plannedStatus: 'attending',
          actualStatus: 'not-logged',
          rescheduledDate: '',
          absenceTreatment: null,
          absenceTreatmentRecordedDate: '',
          invoiceStatus: null,
          plannedAbsence: false,
          hasInvoiceItems: false,
        },
      ],
    });

    expect(screen.queryByText('Planned Attendance')).not.toBeInTheDocument();
    expect(screen.queryByText('Actual Attendance')).not.toBeInTheDocument();
    expect(screen.queryByText('Invoice')).not.toBeInTheDocument();
    expect(screen.getByText('Attendance')).toBeInTheDocument();

    const row = screen.getByText('Attending Student').closest('tr');
    expect(row).not.toBeNull();
    const rowButtons = within(row as HTMLElement).getAllByRole('button');
    await user.click(rowButtons[rowButtons.length - 1]);
    expect(screen.queryByText('Log Absence')).not.toBeInTheDocument();
  });

  it('shows parent attendance from tutor log', () => {
    renderComponent({
      session: {
        id: 'session-1',
        type: 'TRIAL_SESSION',
        start_at: '2026-01-01T00:00:00.000Z',
        end_at: '2026-01-01T01:00:00.000Z',
        class_id: null,
        admin_shift_id: null,
      } as SessionDetailsSession,
      studentsData: [],
      staffData: [],
      tutorLog: {
        id: 'tl1',
        topics: [],
        parentAttendance: [{ parent_id: 'p1', attended: true }],
      },
      parentsData: [
        {
          parent: { id: 'p1', first_name: 'Pat', last_name: 'Parent' } as Tables<'parents'>,
          sessionsParentsId: 'sp-1',
        },
      ],
    });

    expect(screen.getByText('Pat Parent')).toBeInTheDocument();
    expect(screen.getByText('Attended')).toBeInTheDocument();
  });

  it('opens parent modal when parent name is clicked', async () => {
    const user = userEvent.setup();
    const onOpenParent = jest.fn();
    renderComponent({
      session: {
        id: 'session-1',
        type: 'TRIAL_SESSION',
        start_at: '2026-01-01T00:00:00.000Z',
        end_at: '2026-01-01T01:00:00.000Z',
        class_id: null,
        admin_shift_id: null,
      } as SessionDetailsSession,
      studentsData: [],
      staffData: [],
      parentsData: [
        {
          parent: { id: 'p1', first_name: 'Pat', last_name: 'Parent' } as Tables<'parents'>,
          sessionsParentsId: 'sp-1',
        },
      ],
      onOpenParent,
    });

    await user.click(screen.getByRole('button', { name: 'Pat Parent' }));
    expect(onOpenParent).toHaveBeenCalledWith('p1');
  });
});


it('opens absence actions from each student and staff row dropdown', async () => {
  const user = userEvent.setup();
  const onLogAbsenceStudent = jest.fn();
  const onLogAbsenceStaff = jest.fn();
  renderComponent({ onLogAbsenceStudent, onLogAbsenceStaff });
  const studentRow = screen.getByText('Extra Student').closest('tr')!;
  expect(within(studentRow).queryByRole('button', { name: /log absence/i })).not.toBeInTheDocument();
  const studentButtons = within(studentRow).getAllByRole('button');
  await user.click(studentButtons[studentButtons.length - 1]);
  await user.click(await screen.findByRole('menuitem', { name: 'Log Absence' }));
  expect(onLogAbsenceStudent).toHaveBeenCalledWith('student-extra');
  const staffRow = screen.getByText('Staff Member').closest('tr')!;
  expect(within(staffRow).queryByRole('button', { name: /log absence/i })).not.toBeInTheDocument();
  const staffButtons = within(staffRow).getAllByRole('button');
  await user.click(staffButtons[staffButtons.length - 1]);
  await user.click(await screen.findByRole('menuitem', { name: 'Log Absence' }));
  expect(onLogAbsenceStaff).toHaveBeenCalledWith('staff-1');
});


it('renders the date navigation inside Session Information’s Day value', () => {
  renderComponent({ dayNavigation: <button>Choose session date</button> });
  const label = screen.getByText('Day:');
  expect(label.nextElementSibling).toContainElement(screen.getByRole('button', { name: 'Choose session date' }));
});


it('opens the recurring admin shift from its session information', () => {
  const onOpenAdminShift = jest.fn();
  renderComponent({
    session: {
      id: 'shift-session', type: 'ADMIN_SHIFT', admin_shift_id: 'shift-1',
      admin_shift: { id: 'shift-1', day_of_week: 1, start_time: '09:00', end_time: '10:00' },
    },
    onOpenAdminShift,
  });
  expect(screen.getByText('Admin shift:')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Monday/ }));
  expect(onOpenAdminShift).toHaveBeenCalledWith('shift-1');
});
