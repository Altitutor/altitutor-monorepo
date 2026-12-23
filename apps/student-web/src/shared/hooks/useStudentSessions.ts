import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { studentSessionsApi, type StudentSessionWithStaff } from '@/shared/api/sessions';
import { createTimetableDiagnostic, timetableDiagnosticsEnabled } from '@/lib/sentry/timetable-diagnostic';

export function useStudentSessions(
  rangeStart: string, rangeEnd: string, timezone?: string, observeTimetable = false,
) {
  const { queryKey, diagnostic } = useMemo(() => ({
    queryKey: ['student', 'sessions', rangeStart, rangeEnd, timezone],
    diagnostic: timetableDiagnosticsEnabled && observeTimetable ? createTimetableDiagnostic() : undefined,
  }), [observeTimetable, rangeStart, rangeEnd, timezone]);
  useEffect(() => diagnostic?.attach(), [diagnostic]);

  const query = useQuery<StudentSessionWithStaff[]>({
    queryKey,
    queryFn: () => studentSessionsApi.list(rangeStart, rangeEnd, timezone, diagnostic?.begin()),
    staleTime: 1000 * 60 * 3, // 3 minutes
  });
  const terminalError = diagnostic && query.isError && !query.isFetching ? query.error : undefined;
  useEffect(() => {
    diagnostic?.rendered(terminalError);
  }, [diagnostic, terminalError]);
  return query;
}
