import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { LogAbsenceDialog } from '../LogAbsenceDialog';

const mockMutate = jest.fn();
const mockStudent = { id: 'student-1', first_name: 'Alex', last_name: 'Student' };
const mockSession = { id: 'session-1', sessionsStudentsId: 'assignment-1', assignmentUpdatedAt: '2026-12-01T12:00:00Z' };
const mockHomework = { id: 'homework-1', type: 'HOMEWORK_HELP', long_name: 'Homework Help' };
const mockSavedSession = {
  ...mockSession, originalBillingTreatment: 'charge', plannedAbsence: true, replacement: mockHomework,
};
let mockExisting = false;

jest.mock('../../../hooks/useAbsences', () => ({
  useStudentFutureSessions: () => ({ data: mockExisting ? [] : [mockSession], isLoading: false }),
  useLogAbsences: () => ({ mutateAsync: mockMutate }),
}));
jest.mock('../../../hooks/useSessionsQuery', () => ({
  useSessionsWithDetails: () => ({ data: { sessionStudents: {} }, isSuccess: true }),
}));
jest.mock('../../../hooks/useAbsenceInitialData', () => ({
  useMissingStudentSession: () => ({ data: mockExisting ? mockSavedSession : null }),
  useInitialStudentForAbsence: () => ({ data: mockStudent }),
}));
jest.mock('../../../hooks/useIndependentAbsenceData', () => ({
  useAbsenceFinancialEvidence: () => ({ data: { 'assignment-1': {} }, isSuccess: true }),
  useAbsenceReplacementOptions: () => ({ sessions: [mockHomework], loading: false, error: null }),
}));
jest.mock('@/features/students/hooks', () => ({
  useStudentsSearchForAbsence: () => ({ data: { students: [mockStudent] } }),
}));
jest.mock('@/shared/components/dialog-shell', () => ({
  AdminDialogShell: ({
    children, footer, title, subtitle, closeDisabled, onClose,
  }: {
    children: ReactNode; footer: ReactNode; title: string; subtitle: string; closeDisabled?: boolean; onClose(): void;
  }) => (
    <div><button type="button" disabled={closeDisabled} onClick={onClose}>Close</button>
      <h1>{title}</h1><p>{subtitle}</p>{children}{footer}
    </div>
  ),
}));
jest.mock('@/shared/components/EntityActionChip', () => ({
  EntityActionChip: ({ label }: { label: string }) => <span>{label}</span>,
}));
jest.mock('../../SessionsCard', () => ({ SessionsCard: ({ title }: { title: string }) => <span>{title}</span> }));
jest.mock('../../SessionSelect', () => ({
  SessionSelect: ({ onValueChange }: { onValueChange(value: typeof mockHomework): void }) => (
    <button type="button" onClick={() => onValueChange(mockHomework)}>Choose Homework Help</button>
  ),
}));
jest.mock('../../AbsenceInvoiceEffect', () => ({ AbsenceInvoiceEffect: () => <p>Recorded outcome</p> }));
jest.mock('../AbsenceReview', () => ({ AbsenceReview: () => <p>Calendar and invoice review</p> }));
jest.mock('../AbsenceMessageScreen', () => ({
  AbsenceMessageScreen: ({ billingWarning }: { billingWarning?: string }) => <p>{billingWarning ?? 'Absence saved'}</p>,
}));
jest.mock('@altitutor/ui', () => ({
  ...jest.requireActual('@altitutor/ui'),
  Select: ({ children, value, onValueChange }: { children: ReactNode; value: string; onValueChange(next: string): void }) =>
    <select value={value} onChange={(event) => onValueChange(event.target.value)}>{children}</select>,
  SelectTrigger: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => children,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => <option value={value}>{children}</option>,
}));

function open() {
  render(<LogAbsenceDialog isOpen onClose={jest.fn()} staffId="staff-1" initialStudentId="student-1" initialSessionId="session-1" />);
}

function pickHomeworkAndReview() {
  expect(screen.getByRole('radio', { name: 'Book replacement' })).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Choose Homework Help' }));
  const billing = screen.getAllByRole('combobox')[1];
  fireEvent.change(billing, { target: { value: 'charge' } });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByText('Calendar and invoice review')).toBeInTheDocument();
}

beforeEach(() => {
  mockExisting = false;
  mockMutate.mockReset().mockResolvedValue({ success: true });
});

it('requires review and sends a Homework Help replacement independently of the original charge', async () => {
  mockMutate.mockResolvedValueOnce({ success: true, billing: { status: 'queued' }, warning: 'Billing queued for retry' });
  open();
  pickHomeworkAndReview();
  expect(mockMutate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Save absence' }));
  expect(await screen.findByText('Billing queued for retry')).toBeInTheDocument();
  expect(screen.getByText('Free Homework Help')).toBeInTheDocument();
  expect(mockMutate).toHaveBeenCalledWith({
    operations: [expect.objectContaining({
      mode: 'log', student_id: 'student-1', original_sessions_students_id: 'assignment-1',
      target_session_id: 'homework-1', billing_treatment: 'charge', expected_updated_at: mockSession.assignmentUpdatedAt,
    })],
    staffId: 'staff-1',
    reason: { category: 'approved_absence' },
  });
});

it('requires a reason when changing existing billing and retains the replacement', async () => {
  mockExisting = true;
  open();
  expect(screen.getByRole('heading', { name: 'Manage absence' })).toBeInTheDocument();
  fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: 'credit' } });
  expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Reason for change or override'), { target: { value: 'Reviewed exception' } });
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(mockMutate).toHaveBeenCalled());
  expect(mockMutate.mock.calls[0][0].operations[0]).toMatchObject({
    mode: 'edit', target_session_id: 'homework-1', billing_treatment: 'credit', reason_note: 'Reviewed exception',
  });
});

it('guards a pending submission and allows retry after a failed request', async () => {
  let finish!: (value: { success: boolean; error?: string }) => void;
  mockMutate.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  open();
  pickHomeworkAndReview();
  const save = screen.getByRole('button', { name: 'Save absence' });
  fireEvent.click(save);
  expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
  fireEvent.click(save);
  expect(mockMutate).toHaveBeenCalledTimes(1);
  await act(async () => finish({ success: false, error: 'Billing is currently processing' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Billing is currently processing');
  fireEvent.click(screen.getByRole('button', { name: 'Save absence' }));
  expect(await screen.findByText('Absence saved')).toBeInTheDocument();
  expect(mockMutate).toHaveBeenCalledTimes(2);
});
