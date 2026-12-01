import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { getResourceTopicFileCounts, getResourceTopics, getTopicFiles } from './resources-api';

export function useResourceTopics(subjectId?: string) {
  return useQuery({
    queryKey: ['tutor-resource-topics', subjectId],
    queryFn: () => subjectId ? getResourceTopics(subjectId) : [],
    enabled: Boolean(subjectId),
  });
}

export function useResourceTopicFiles(topicId?: string) {
  return useQuery({
    queryKey: ['tutor-topic-files', topicId],
    queryFn: () => topicId ? getTopicFiles(topicId) : [],
    enabled: Boolean(topicId),
  });
}

export function useFileCounts(subjectId: string, topicIds: string[]) {
  const counts = useQuery({
    queryKey: ['tutor-topic-file-counts', subjectId, topicIds],
    queryFn: () => getResourceTopicFileCounts(topicIds),
    enabled: Boolean(subjectId && topicIds.length),
  });
  return useMemo(() => new Map(counts.data), [counts.data]);
}
