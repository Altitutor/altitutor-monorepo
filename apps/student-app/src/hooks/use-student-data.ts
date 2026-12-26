import { keepPreviousData, skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { applyNotificationPatch } from '@/features/notifications/inbox';
import { studentApi, type NotificationPatch, type StudentNotification } from '@/lib/student-api';

export const studentKeys = {
  sessions: ['student', 'sessions'] as const,
  classes: ['student', 'classes'] as const,
  billing: ['student', 'billing'] as const,
  invoices: ['student', 'invoices'] as const,
  subscriptions: ['student', 'subscriptions'] as const,
  profile: ['student', 'profile'] as const,
  subjects: ['student', 'resources', 'subjects'] as const,
};

export function useCalendarSessions(fromIso: string, toIso: string) {
  return useQuery({
    queryKey: ['student', 'calendar', fromIso, toIso],
    queryFn: ({ signal }) => studentApi.listCalendarSessions(fromIso, toIso, signal),
    placeholderData: keepPreviousData,
  });
}

export function useSessionAttendance(sessionId: string) {
  return useQuery({
    queryKey: ['student', 'sessions', sessionId, 'attendance'],
    queryFn: () => studentApi.getSessionAttendance(sessionId),
    enabled: Boolean(sessionId),
  });
}

export function useSubjectCovers(subjectIds: string[]) {
  return useQuery({
    queryKey: ['student', 'resources', 'covers', subjectIds],
    queryFn: () => studentApi.listSubjectCovers(subjectIds),
    enabled: subjectIds.length > 0,
    staleTime: 45 * 60_000,
  });
}

export function useUpcomingSessions() {
  return useQuery({ queryKey: studentKeys.sessions, queryFn: studentApi.listUpcomingSessions });
}

export function useStudentClasses() {
  return useQuery({ queryKey: studentKeys.classes, queryFn: studentApi.listClasses });
}

export function useClassDetail(classId: string) {
  return useQuery({ queryKey: ['student', 'classes', classId], queryFn: () => studentApi.getClass(classId) });
}

export function useClassSessions(classId: string) {
  return useQuery({ queryKey: ['student', 'classes', classId, 'sessions'], queryFn: () => studentApi.listClassSessions(classId) });
}

export function useSessionDetail(sessionId: string) {
  return useQuery({ queryKey: ['student', 'sessions', sessionId], queryFn: () => studentApi.getSession(sessionId), enabled: Boolean(sessionId) });
}

export function useResourceSubjects() {
  return useQuery({ queryKey: studentKeys.subjects, queryFn: studentApi.listSubjects });
}

export function useResourceTopics(subjectId: string) {
  return useQuery({ queryKey: ['student', 'resources', subjectId, 'topics'], queryFn: () => studentApi.listTopics(subjectId) });
}

const topicIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function useResourceFiles(topicId?: string) {
  const validTopicId = typeof topicId === 'string' && topicId.length === 36 && topicIdPattern.test(topicId);
  return useQuery({
    queryKey: ['student', 'resources', topicId, 'files'],
    queryFn: validTopicId ? () => studentApi.listFiles(topicId) : skipToken,
  });
}

export function useResourceSubjectFiles(subjectId: string, topicIds: string[]) {
  return useQuery({
    queryKey: ['student', 'resources', subjectId, 'files', topicIds],
    queryFn: () => studentApi.listFilesForTopics(topicIds),
    enabled: topicIds.length > 0,
  });
}

export function useBilling() {
  return useQuery({ queryKey: studentKeys.billing, queryFn: studentApi.getBilling });
}

export function useInvoices(limit = 6) {
  return useQuery({ queryKey: [...studentKeys.invoices, limit], queryFn: () => studentApi.listInvoices(limit) });
}

export function useSubscriptions() {
  return useQuery({ queryKey: studentKeys.subscriptions, queryFn: studentApi.listSubscriptions });
}

export function useProfile() {
  return useQuery({ queryKey: studentKeys.profile, queryFn: studentApi.getProfile });
}

export const notificationKey = ['student', 'notifications'] as const;

export function useNotifications() {
  return useQuery({ queryKey: notificationKey, queryFn: studentApi.listNotifications, refetchInterval: 60_000 });
}

export function useUpdateNotifications() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: NotificationPatch) => studentApi.patchNotifications(patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: notificationKey });
      const previous = queryClient.getQueryData<StudentNotification[]>(notificationKey);
      if (previous) {
        queryClient.setQueryData(notificationKey, applyNotificationPatch(previous, patch, new Date().toISOString()));
      }
      return { previous };
    },
    onError: (_error, _patch, context) => {
      if (context?.previous) queryClient.setQueryData(notificationKey, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: notificationKey }),
  });
}

export function useSessionLogResources(sessionID: string) {
  return useQuery({ queryKey: ['student', 'session-log-resources', sessionID], queryFn: () => studentApi.getSessionLogResources(sessionID), enabled: Boolean(sessionID) });
}
