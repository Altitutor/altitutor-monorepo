import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { captureEvent } from '@sentry/nextjs';
import { studentSessionsApi, type StudentSessionWithStaff } from '@/shared/api/sessions';
import { createTimetableDiagnostic, timetableDiagnosticsEnabled } from '@/lib/sentry/timetable-diagnostic';

export function useStudentSessions(
  rangeStart: string, rangeEnd: string, timezone?: string, observeTimetable = false,
) {
  const queryClient = useQueryClient();
  const queryKey = useMemo(
    () => ['student', 'sessions', rangeStart, rangeEnd, timezone],
    [rangeStart, rangeEnd, timezone],
  );
  const diagnostic = useMemo(
    () => timetableDiagnosticsEnabled && observeTimetable ? createTimetableDiagnostic(queryKey, captureEvent) : undefined,
    [observeTimetable, queryKey],
  );
  useEffect(() => () => diagnostic?.dispose(), [diagnostic]);

  const query = useQuery<StudentSessionWithStaff[]>({
    queryKey,
    queryFn: ({ client }) => studentSessionsApi.list(rangeStart, rangeEnd, timezone, diagnostic?.begin(client)),
    staleTime: 1000 * 60 * 3, // 3 minutes
  });
  const state = diagnostic && !query.isFetching ? queryClient.getQueryState(queryKey) : undefined;
  useEffect(() => {
    diagnostic?.rendered(state, query.isError);
  }, [diagnostic, state, query.isError]);
  return query;
}
