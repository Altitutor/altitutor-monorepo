import { act, fireEvent, render, screen } from '@testing-library/react';
import { TutorDashboardHome } from '../tutor-dashboard-home';

jest.mock('@altitutor/ui', () => ({
  Button: ({ children }: { children: React.ReactNode }) => children,
  useCalendarTimezones: () => ({ timezone: 'Australia/Adelaide' }),
}));

jest.mock('@/shared/components/layouts', () => ({
  TutorPageContainer: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('../TutorDashboardUpdatesCard', () => ({
  TutorDashboardUpdatesCard: () => null,
}));

jest.mock('@/features/tutor-logs/components', () => ({
  LogSessionModal: () => null,
  UnloggedSessionsTableSection: () => null,
}));

jest.mock('@/features/sessions/hooks/useSessionsQuery', () => ({
  useTutorSessionsInRange: () => ({ data: [], isLoading: false, isError: false }),
}));

jest.mock('@/features/sessions/components/TutorTodaySessionsCalendarView', () => ({
  TutorTodaySessionsCalendarView: ({ onOpenSession }: { onOpenSession: (id: string) => void }) => (
    <>
      <button type="button" onClick={() => onOpenSession('session-1')}>Open first session</button>
      <button type="button" onClick={() => onOpenSession('session-2')}>Open second session</button>
    </>
  ),
}));

jest.mock('@/features/sessions/components/SessionModal', () => ({
  SessionModal: ({ isOpen, sessionId, onClose }: {
    isOpen: boolean;
    sessionId: string | null;
    onClose: () => void;
  }) => isOpen && (
    <section>
      <output>{sessionId}</output>
      <button type="button" onClick={onClose}>Close session</button>
    </section>
  ),
}));

it('keeps a replacement dashboard selection opened during the close animation', () => {
  jest.useFakeTimers();
  try {
    render(<TutorDashboardHome firstName="Tutor" staffId={null} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open first session' }));
    expect(screen.getByRole('status')).toHaveTextContent('session-1');
    fireEvent.click(screen.getByRole('button', { name: 'Close session' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open second session' }));
    expect(screen.getByRole('status')).toHaveTextContent('session-2');

    act(() => jest.advanceTimersByTime(300));
    expect(screen.getByRole('status')).toHaveTextContent('session-2');
  } finally {
    jest.useRealTimers();
  }
});
