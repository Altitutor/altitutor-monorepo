import { act, fireEvent, render, screen } from '@testing-library/react';
import ClassesPage from '@/app/(tutor)/classes/page';
import { TutorDashboardHome } from '@/features/dashboard/components/tutor-dashboard-home';
import { PayTierPageContent } from '@/features/pay-tier/components/PayTierPageContent';

jest.mock('@altitutor/ui', () => ({
  Button: ({ children }: { children: React.ReactNode }) => children,
  useCalendarTimezones: () => ({ timezone: 'Australia/Adelaide' }),
}));

jest.mock('@/shared/components/layouts', () => ({
  TutorPageContainer: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/features/dashboard/components/TutorDashboardUpdatesCard', () => ({
  TutorDashboardUpdatesCard: () => null,
}));

jest.mock('@/features/tutor-logs/components', () => ({
  LogSessionModal: () => null,
  TutorLogsPanel: () => null,
  UnloggedSessionsTableSection: () => null,
}));

jest.mock('@/features/tutor-logs/hooks', () => ({
  useUnloggedSessions: () => ({ data: [] }),
}));

jest.mock('@/features/staff/hooks/useStaffQuery', () => ({
  useCurrentStaff: () => ({ data: null }),
}));

jest.mock('next/navigation', () => {
  const searchParams = new URLSearchParams();
  const router = { push: jest.fn(), replace: jest.fn() };
  return { useSearchParams: () => searchParams, useRouter: () => router };
});

jest.mock('@/features/calendar/components', () => ({
  CalendarSubscriptionDialog: () => null,
}));

jest.mock('@/features/classes/components/TutorClassesTable', () => ({
  TutorClassesTable: () => null,
}));

jest.mock('@/shared/components/segmented-tab-panel', () => ({
  SegmentedTabPanel: ({ children }: { children: React.ReactNode }) => children,
  SegmentedTabPanelContent: ({ children, when, activeTab }: {
    children: React.ReactNode;
    when: string;
    activeTab: string;
  }) => when === activeTab ? children : null,
}));

jest.mock('@/features/pay-tier/hooks/usePayTierProgress', () => ({
  usePayTierProgress: () => ({ data: { checkIns: [] }, isLoading: false, isError: false }),
}));

jest.mock('@/features/pay-tier/components/PayTierTierCards', () => ({
  PayTierTierCards: () => null,
}));

jest.mock('@/features/pay-tier/components/PayTierHowItWorksDialog', () => ({
  PayTierHowItWorksDialog: () => null,
}));

jest.mock('@/features/sessions/hooks/useSessionsQuery', () => ({
  useTutorSessionsInRange: () => ({ data: [], isLoading: false, isError: false }),
}));

jest.mock('@/features/sessions/components/TutorTodaySessionsCalendarView', () => ({
  TutorTodaySessionsCalendarView: (props: { onOpenSession: (id: string) => void }) => <SelectionButtons {...props} />,
}));

jest.mock('@/features/sessions/components/SessionsCalendarView', () => ({
  SessionsCalendarView: (props: { onOpenSession: (id: string) => void }) => <SelectionButtons {...props} />,
}));

jest.mock('@/features/pay-tier/components/PayTierCheckInsTable', () => ({
  PayTierCheckInsTable: (props: { onOpenSession: (id: string) => void }) => <SelectionButtons {...props} />,
}));

function SelectionButtons({ onOpenSession }: { onOpenSession: (id: string) => void }) {
  return (
    <>
      <button type="button" onClick={() => onOpenSession('session-1')}>Open first session</button>
      <button type="button" onClick={() => onOpenSession('session-2')}>Open second session</button>
    </>
  );
}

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

it.each([
  ['Dashboard', () => <TutorDashboardHome firstName="Tutor" staffId={null} />],
  ['Classes', ClassesPage],
  ['Pay Tier', PayTierPageContent],
] as const)('keeps a replacement %s selection opened during the close animation', (_surface, Entrypoint) => {
  jest.useFakeTimers();
  try {
    render(<Entrypoint />);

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
