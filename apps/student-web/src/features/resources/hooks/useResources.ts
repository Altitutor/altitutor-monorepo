import { useQuery, useQueryClient } from '@tanstack/react-query';
import { normalizeSlug } from '@altitutor/shared';
import { RESOURCE_SIGNED_URL_LIFETIME_SECONDS, resourcesApi } from '../api/resources';
import type { ResourceSubject, ResourceSubjectNavItem } from '../lib/types';
import type { createResourceFileDiagnostic } from '@/lib/sentry/resource-file-diagnostic';

type FileDiagnostic = ReturnType<typeof createResourceFileDiagnostic>;

const RESOURCE_SIGNED_URL_REFRESH_SAFETY_SECONDS = 10 * 60;
const RESOURCE_SIGNED_URL_REFRESH_INTERVAL_MS =
  (RESOURCE_SIGNED_URL_LIFETIME_SECONDS - RESOURCE_SIGNED_URL_REFRESH_SAFETY_SECONDS) * 1000;

export function useResourceAccessBySubject() {
  return useQuery({
    queryKey: ['resources', 'access-by-subject'],
    queryFn: resourcesApi.getAccessBySubjectId,
    staleTime: 60_000,
  });
}

export function useResourceSubjectNavItems() {
  return useQuery({
    queryKey: ['resources', 'subject-nav'],
    queryFn: resourcesApi.getMySubjectNavItems,
  });
}

export function useResourceSubjects() {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: ['resources', 'subjects'],
    queryFn: resourcesApi.getMySubjects,
    placeholderData: () => {
      const subjects = queryClient.getQueryData<ResourceSubjectNavItem[]>(['resources', 'subject-nav']);
      return subjects as ResourceSubject[] | undefined;
    },
  });
}

export function useResourceSubject(subjectShortName: string) {
  const queryClient = useQueryClient();

  return useQuery({
    queryKey: ['resources', 'subject', subjectShortName],
    queryFn: () => resourcesApi.getSubjectByShortName(subjectShortName),
    enabled: Boolean(subjectShortName),
    initialData: () => {
      const subjects = queryClient.getQueryData<ResourceSubjectNavItem[]>(['resources', 'subject-nav']);
      if (!subjects) return undefined;
      const slug = normalizeSlug(subjectShortName);
      const subject =
        subjects?.find((item) => normalizeSlug(item.short_name ?? '') === slug) ??
        subjects?.find((item) => normalizeSlug(item.name ?? '') === slug) ??
        null;
      return subject as ResourceSubject | null;
    },
  });
}

export function useResourceTopics(subjectId: string | null) {
  return useQuery({
    queryKey: ['resources', 'topics', subjectId],
    queryFn: () => {
      if (!subjectId) throw new Error('Subject ID is required');
      return resourcesApi.getTopicsBySubject(subjectId);
    },
    enabled: Boolean(subjectId),
  });
}

export function useResourceTopic(subjectId: string | null, topicCode: string | null) {
  return useQuery({
    queryKey: ['resources', 'topic', subjectId, topicCode],
    queryFn: () => {
      if (!subjectId || !topicCode) throw new Error('Subject ID and topic code are required');
      return resourcesApi.getTopicByCode(subjectId, topicCode);
    },
    enabled: Boolean(subjectId && topicCode),
  });
}

export function useResourceFileCountsBySubject(subjectId: string | null) {
  return useQuery({
    queryKey: ['resources', 'file-counts', subjectId],
    queryFn: () => {
      if (!subjectId) throw new Error('Subject ID is required');
      return resourcesApi.getFileCountsBySubject(subjectId);
    },
    enabled: Boolean(subjectId),
  });
}

export function useResourceTopicFiles(topicId: string | null, diagnostic?: FileDiagnostic) {
  return useQuery({
    queryKey: ['resources', 'topic-files', topicId],
    queryFn: () => {
      if (!topicId) throw new Error('Topic ID is required');
      return resourcesApi.getTopicFiles(topicId, diagnostic?.begin('list'));
    },
    enabled: Boolean(topicId),
  });
}

export function useResourceTopicFile(topicId: string | null, fileCode: string | null, diagnostic?: FileDiagnostic) {
  return useQuery({
    queryKey: ['resources', 'topic-file', topicId, fileCode],
    queryFn: () => {
      if (!topicId || !fileCode) throw new Error('Topic ID and file code are required');
      return resourcesApi.getTopicFileByCode(topicId, fileCode, diagnostic?.begin('detail'));
    },
    enabled: Boolean(topicId && fileCode),
  });
}

export function useResourceSignedFileUrl(topicId: string | null, fileCode: string | null, diagnostic?: FileDiagnostic) {
  return useQuery({
    queryKey: ['resources', 'topic-file-url', topicId, fileCode],
    queryFn: async () => {
      if (!topicId || !fileCode) throw new Error('Topic ID and file code are required');
      const file = await resourcesApi.getTopicFileByCode(topicId, fileCode, diagnostic?.begin('signed_url_lookup'));
      if (!file) return null;
      return resourcesApi.getSignedFileUrl(file);
    },
    enabled: Boolean(topicId && fileCode),
    staleTime: RESOURCE_SIGNED_URL_REFRESH_INTERVAL_MS,
    refetchInterval: (query) => {
      if (!query.state.data) return false;
      const nextRefreshAt = query.state.status === 'error'
        ? query.state.errorUpdatedAt + 60_000
        : query.state.dataUpdatedAt + RESOURCE_SIGNED_URL_REFRESH_INTERVAL_MS;
      return Math.max(1000, nextRefreshAt - Date.now());
    },
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
}
