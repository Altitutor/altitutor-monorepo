import { useQuery } from '@tanstack/react-query';
import { studentSessionsApi, type StudentSessionWithStaff } from '@/shared/api/sessions';

export function useStudentSessions(rangeStart: string, rangeEnd: string, timezone?: string) {
  return useQuery<StudentSessionWithStaff[]>({
    queryKey: ['student', 'sessions', rangeStart, rangeEnd, timezone],
    queryFn: () => studentSessionsApi.list(rangeStart, rangeEnd, timezone),
    staleTime: 1000 * 60 * 3, // 3 minutes
  });
}
