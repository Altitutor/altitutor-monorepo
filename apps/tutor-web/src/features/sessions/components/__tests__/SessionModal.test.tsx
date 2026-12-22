import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SessionModal } from '../SessionModal';
import { sessionsApi } from '../../api/sessions';
import type { UseSessionModalDataReturn } from '../../hooks/useSessionModalData';
import type { FlattenedSessionDetail } from '../../utils/session-helpers';

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const mockUseSessionModalData = jest.fn();
const mockOnNoteAdded = jest.fn<void, [() => void]>();

jest.mock('../../hooks/useSessionModalData', () => ({
  useSessionModalData: (...args: unknown[]) => mockUseSessionModalData(...args),
}));

jest.mock('../../api/sessions', () => ({
  sessionsApi: {
    getSessionWithDetails: jest.fn(),
    getTutorLogBySessionId: jest.fn().mockResolvedValue(null),
  },
}));

jest.mock('../../hooks/useSharedLessonDocuments', () => ({
  useSharedLessonDocuments: () => ({ data: [], error: null }),
}));

jest.mock('../../hooks/useSessionNotes', () => ({
  useSessionNotes: () => ({ data: [] }),
}));

jest.mock('../SessionNotes', () => ({
  SessionNotes: ({ onNoteAdded }: { onNoteAdded: () => void }) => {
    mockOnNoteAdded(onNoteAdded);
    return null;
  },
}));

jest.mock('../SessionLessonPlanEditor', () => ({
  SessionLessonPlanEditor: () => null,
}));

jest.mock('@altitutor/ui', () => ({
  ...jest.requireActual('@altitutor/ui/components/calendar-event-times'),
  useCalendarTimezones: () => ({ timezone: 'Australia/Adelaide', venueTimezone: 'Australia/Adelaide' }),
  Sheet: ({ children, open }: { children: React.ReactNode; open?: boolean }) =>
    open ? <div>{children}</div> : null,
  SheetContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SheetHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
  SheetDescription: (props: React.HTMLAttributes<HTMLParagraphElement>) => <p {...props} />,
  AccountClassBadge: () => null,
  Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />,
  SessionInfoGrid: () => <div>session-info</div>,
  Badge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Table: ({ children }: { children: React.ReactNode }) => <table>{children}</table>,
  TableHeader: ({ children }: { children: React.ReactNode }) => <thead>{children}</thead>,
  TableBody: ({ children }: { children: React.ReactNode }) => <tbody>{children}</tbody>,
  TableRow: ({ children }: { children: React.ReactNode }) => <tr>{children}</tr>,
  TableHead: ({ children }: { children: React.ReactNode }) => <th>{children}</th>,
  TableCell: ({ children }: { children: React.ReactNode }) => <td>{children}</td>,
  TooltipProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Tooltip: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TooltipContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

function checkInSession(): FlattenedSessionDetail {
  return {
    session_id: 'session-1',
    session_type: 'CHECK_IN',
    class_id: null,
    subject_id: null,
    start_at: '2026-09-20T01:00:00.000Z',
    end_at: '2026-09-20T01:30:00.000Z',
    day_of_week: null,
    start_time: null,
    end_time: null,
    room: null,
    class_level: null,
    class_status: null,
    subject_name: null,
    subject_curriculum: null,
    subject_discipline: null,
    subject_level: null,
    subject_color: null,
    subject_year_level: null,
    subject_short_name: null,
    subject_long_name: null,
    students: [],
    staff: [],
    parents: [{ id: 'p1', first_name: 'Pat', last_name: 'Parent' }],
  };
}

function modalData(overrides: Partial<UseSessionModalDataReturn> = {}): UseSessionModalDataReturn {
  return {
    session: checkInSession(),
    tutorLog: null,
    allTopics: [],
    studentsData: [],
    staffData: [],
    parentsData: [
      {
        parent: { id: 'p1', first_name: 'Pat', last_name: 'Parent' },
        attendanceStatus: 'not-logged',
      },
    ],
    subject: null,
    isLoading: false,
    hasDetailLoadError: false,
    retryLoad: jest.fn(),
    refresh: jest.fn(),
    ...overrides,
  };
}

describe('SessionModal parents', () => {
  beforeEach(() => {
    mockUseSessionModalData.mockReset();
  });

  it('shows a parents section on check-in sessions', () => {
    mockUseSessionModalData.mockReturnValue(modalData());

    render(<SessionModal isOpen sessionId="session-1" onClose={jest.fn()} />);

    expect(screen.getByText('Parents (1)')).toBeInTheDocument();
    expect(screen.getByText('Pat Parent')).toBeInTheDocument();
  });

  it('does not show a parents section on class sessions', () => {
    mockUseSessionModalData.mockReturnValue(
      modalData({
        session: { ...checkInSession(), session_type: 'CLASS' },
      })
    );

    render(<SessionModal isOpen sessionId="session-1" onClose={jest.fn()} />);

    expect(screen.queryByText('Parents (1)')).not.toBeInTheDocument();
    expect(screen.queryByText('Pat Parent')).not.toBeInTheDocument();
  });
});

describe('Session detail failure recovery', () => {
  const detailRow: NonNullable<Awaited<ReturnType<typeof sessionsApi.getSessionWithDetails>>> = {
    ...checkInSession(),
    long_name: null,
    original_end_at: null,
    original_start_at: null,
    parents: [{ id: 'p1', first_name: 'Pat', last_name: 'Parent' }],
    session_created_at: null,
    session_type: 'CHECK_IN',
    session_updated_at: null,
    short_name: null,
    staff: null,
    students: null,
    subject_curriculum: null,
    subject_discipline: null,
  };
  const transportError = { message: 'TypeError: Failed to fetch', code: '', details: '', hint: '' };

  beforeEach(() => {
    mockUseSessionModalData.mockImplementation(
      jest.requireActual<typeof import('../../hooks/useSessionModalData')>(
        '../../hooks/useSessionModalData',
      ).useSessionModalData,
    );
    jest.mocked(sessionsApi.getSessionWithDetails).mockReset();
    mockOnNoteAdded.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    mockUseSessionModalData.mockReset();
  });

  it('offers an in-place retry after a statusless error from the detail read', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.mocked(sessionsApi.getSessionWithDetails)
      .mockRejectedValueOnce(transportError)
      .mockResolvedValueOnce(detailRow);

    render(<SessionModal isOpen sessionId="session-1" onClose={jest.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load session details.');
    expect(screen.queryByText('Session Information')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Session Information')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(sessionsApi.getSessionWithDetails).toHaveBeenNthCalledWith(1, 'session-1');
    expect(sessionsApi.getSessionWithDetails).toHaveBeenNthCalledWith(2, 'session-1');
  });

  it('keeps a successful empty detail response distinct from an error', async () => {
    jest.mocked(sessionsApi.getSessionWithDetails).mockResolvedValueOnce(null);
    render(<SessionModal isOpen sessionId="session-1" onClose={jest.fn()} />);

    await waitFor(() => expect(screen.queryByText('Loading session details...')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('ignores a failed detail read from an earlier selection', async () => {
    let failPreviousRead: () => void = () => {
      throw new Error('Previous detail read was never started');
    };
    jest.mocked(sessionsApi.getSessionWithDetails)
      .mockImplementationOnce(() => new Promise((_resolve, reject) => {
        failPreviousRead = () => reject(transportError);
      }))
      .mockResolvedValueOnce({ ...detailRow, session_id: 'session-2' });

    const onClose = jest.fn();
    const { rerender } = render(<SessionModal isOpen sessionId="session-1" onClose={onClose} />);
    rerender(<SessionModal isOpen sessionId="session-2" onClose={onClose} />);
    expect(await screen.findByText('Session Information')).toBeInTheDocument();

    await act(async () => failPreviousRead());
    expect(screen.getByText('Session Information')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(sessionsApi.getSessionWithDetails).toHaveBeenNthCalledWith(2, 'session-2');
  });

  it('runs each post-log refresh once and ignores it after switching sessions', async () => {
    let resolvePreviousRefresh: () => void = () => {
      throw new Error('Previous detail refresh was never started');
    };
    jest.mocked(sessionsApi.getSessionWithDetails)
      .mockResolvedValueOnce(detailRow)
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolvePreviousRefresh = () => resolve(detailRow);
      }))
      .mockResolvedValueOnce({
        ...detailRow,
        session_id: 'session-2',
        parents: [{ id: 'p2', first_name: 'Morgan', last_name: 'Parent' }],
      })
      .mockImplementation(() => new Promise(() => {}));

    const onClose = jest.fn();
    const { rerender } = render(<SessionModal isOpen sessionId="session-1" onClose={onClose} refreshTrigger={0} />);
    expect(await screen.findByText('Pat Parent')).toBeInTheDocument();
    const previousNoteRefresh = mockOnNoteAdded.mock.lastCall?.[0];
    if (!previousNoteRefresh) throw new Error('Previous note refresh was not registered');
    rerender(<SessionModal isOpen sessionId="session-1" onClose={onClose} refreshTrigger={1} />);
    expect(sessionsApi.getSessionWithDetails).toHaveBeenNthCalledWith(2, 'session-1');

    rerender(<SessionModal isOpen sessionId="session-2" onClose={onClose} refreshTrigger={1} />);
    expect(await screen.findByText('Morgan Parent')).toBeInTheDocument();
    await act(async () => {
      resolvePreviousRefresh();
      previousNoteRefresh();
    });

    expect(screen.getByText('Morgan Parent')).toBeInTheDocument();
    expect(screen.queryByText('Pat Parent')).not.toBeInTheDocument();
    expect(sessionsApi.getSessionWithDetails).toHaveBeenCalledTimes(3);
  });

  it('ignores a late note completion after reopening the same session', async () => {
    jest.mocked(sessionsApi.getSessionWithDetails)
      .mockResolvedValueOnce(detailRow)
      .mockResolvedValueOnce({
        ...detailRow,
        parents: [{ id: 'p2', first_name: 'Morgan', last_name: 'Parent' }],
      })
      .mockResolvedValue(detailRow);

    const onClose = jest.fn();
    const { rerender } = render(<SessionModal isOpen sessionId="session-1" onClose={onClose} />);
    expect(await screen.findByText('Pat Parent')).toBeInTheDocument();
    const previousNoteRefresh = mockOnNoteAdded.mock.lastCall?.[0];
    if (!previousNoteRefresh) throw new Error('Previous note refresh was not registered');

    rerender(<SessionModal isOpen={false} sessionId="session-1" onClose={onClose} />);
    rerender(<SessionModal isOpen sessionId="session-1" onClose={onClose} />);
    expect(await screen.findByText('Morgan Parent')).toBeInTheDocument();
    await act(async () => previousNoteRefresh());

    expect(screen.getByText('Morgan Parent')).toBeInTheDocument();
    expect(sessionsApi.getSessionWithDetails).toHaveBeenCalledTimes(2);
  });
});
