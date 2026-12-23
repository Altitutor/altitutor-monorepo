import React, { StrictMode } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { AuthProvider, useAuth } from '../AuthProvider';
import { setTimetableDiagnosticSink } from '@/lib/sentry/timetable-diagnostic';
import { useStudentSessions } from '@/shared/hooks/useStudentSessions';

let notify: (event: AuthChangeEvent, session: Session | null) => void;
const mockSetUser = jest.fn();
const mockSetLoading = jest.fn();
const mockFetchUser = jest.fn();
const mockList = jest.fn();
const mockSupabase = {
  auth: {
    getSession: jest.fn().mockResolvedValue({ data: { session: null }, error: null }),
    getUser: mockFetchUser,
    onAuthStateChange: jest.fn((callback) => {
      notify = callback;
      return { data: { subscription: { unsubscribe: jest.fn() } } };
    }),
  },
};

jest.mock('@sentry/nextjs', () => ({ captureEvent: jest.fn(), setUser: jest.fn() }));
jest.mock('@/shared/lib/supabase/client', () => ({ useSupabaseClient: () => mockSupabase }));
jest.mock('@/shared/lib/supabase/auth', () => ({
  useAuthStore: () => ({ setUser: mockSetUser, setLoading: mockSetLoading }),
}));
jest.mock('@/shared/api/sessions', () => ({ studentSessionsApi: { list: (...args: unknown[]) => mockList(...args) } }));
jest.mock('@/lib/sentry/timetable-diagnostic', () => ({
  ...jest.requireActual('@/lib/sentry/timetable-diagnostic'), timetableDiagnosticsEnabled: true,
}));

function SessionState() {
  const { isLoading, session } = useAuth();
  return <p>{isLoading ? 'loading' : session ? 'session' : 'no session'}</p>;
}

it('preserves the existing missing-user fallback with diagnostics enabled in Strict Mode', async () => {
  const account = { id: 'synthetic-user' };
  mockFetchUser.mockResolvedValue({ data: { user: account }, error: null });
  const client = new QueryClient();
  const view = render(<StrictMode><QueryClientProvider client={client}>
    <AuthProvider><SessionState /></AuthProvider>
  </QueryClientProvider></StrictMode>);
  try {
    await screen.findByText('no session');
    await act(async () => { notify('SIGNED_IN', {} as Session); });
    expect(mockFetchUser).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mockSetUser).toHaveBeenLastCalledWith(account));
    expect(screen.getByText('session')).toBeVisible();
  } finally {
    view.unmount();
    client.clear();
  }
});

const timetableKey = ['student', 'sessions', 'start', 'end', undefined];
const accountA = { user: { id: 'synthetic-a' } } as Session;
const accountB = { user: { id: 'synthetic-b' } } as Session;

function Timetable() {
  const query = useStudentSessions('start', 'end', undefined, true);
  return <p>{query.isError ? 'timetable error rendered' : query.isSuccess ? 'timetable ready' : 'loading timetable'}</p>;
}

it.each(['focus', 'different account', 'signed out', 'unidentified account'] as const)(
  'fences an in-flight read correctly through %s in the Strict Mode provider and hook',
  async transition => {
    const capture = jest.fn();
    setTimetableDiagnosticSink(capture);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let fail!: () => void;
    mockList.mockImplementationOnce((_start, _end, _timezone, observeFailure: (status: number, error: object) => void) =>
      new Promise((_resolve, reject) => {
        fail = () => {
          const error = new Error('synthetic response');
          observeFailure(502, error);
          reject(error);
        };
      }));
    const tree = (active: boolean) => <StrictMode><QueryClientProvider client={client}>
      <AuthProvider><SessionState />{active && <Timetable />}</AuthProvider>
    </QueryClientProvider></StrictMode>;
    const view = render(tree(false));
    try {
      await screen.findByText('no session');
      await act(async () => { notify('INITIAL_SESSION', accountA); });
      view.rerender(tree(true));
      await screen.findByText('loading timetable');
      expect(mockList).toHaveBeenCalledTimes(1); // Strict Mode reused the original request.
      await act(async () => {
        notify('TOKEN_REFRESHED', accountA);
        notify('SIGNED_IN', accountA); // Normal SDK visibility recovery.
        if (transition === 'different account') notify('SIGNED_IN', accountB);
        if (transition === 'signed out') notify('SIGNED_OUT', null);
        if (transition === 'unidentified account') notify('SIGNED_IN', {} as Session);
        fail();
      });
      if (transition === 'signed out') {
        expect(client.getQueryState(timetableKey)?.error).toBeFalsy();
      } else {
        await screen.findByText('timetable error rendered');
      }
      if (transition === 'focus') {
        expect(capture).toHaveBeenCalledTimes(1);
        expect(capture).toHaveBeenCalledWith({ status: 502, browserSession: 'present', refreshOrder: 'during_read' });
      } else {
        expect(capture).not.toHaveBeenCalled();
      }
    } finally {
      view.unmount();
      client.clear();
      mockList.mockReset();
      setTimetableDiagnosticSink(undefined);
    }
  },
);

it('keeps the in-flight timetable read alive when its final observer unmounts', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let finish!: (data: unknown[]) => void;
  mockList.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const tree = (active: boolean) => <StrictMode><QueryClientProvider client={client}>
    <AuthProvider>{active && <Timetable />}</AuthProvider>
  </QueryClientProvider></StrictMode>;
  const view = render(tree(true));
  try {
    await screen.findByText('loading timetable');
    view.rerender(tree(false));
    await act(async () => { finish([]); });
    expect(client.getQueryData(timetableKey)).toEqual([]);
    expect(mockList).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    client.clear();
    mockList.mockReset();
  }
});
