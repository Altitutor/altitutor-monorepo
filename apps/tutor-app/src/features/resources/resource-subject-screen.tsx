import { buildTopicTree } from '@altitutor/shared';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo } from 'react';

import { EmptyBlock, ErrorBlock, LoadingBlock, TutorScreen } from '@/components/tutor-ui';

import { useFileCounts, useResourceTopics } from './resource-hooks';
import { getResourceSubject } from './resources-api';
import { TopicTree } from './topic-tree';

export default function ResourceSubjectScreen() {
  const router = useRouter();
  const { subjectId, title } = useLocalSearchParams<{ subjectId: string; title?: string }>();
  const subject = useQuery({
    queryKey: ['tutor-resource-subject', subjectId],
    queryFn: () => getResourceSubject(subjectId),
  });
  const topics = useResourceTopics(subjectId);
  const tree = useMemo(() => buildTopicTree(topics.data ?? []), [topics.data]);
  const topicIds = useMemo(() => (topics.data ?? []).flatMap((topic) => topic.id ? [topic.id] : []), [topics.data]);
  const fileCounts = useFileCounts(subjectId, topicIds);
  const heading = subject.data?.name || title || 'Topics';

  return (
    <TutorScreen title={heading} largeTitle={false}>
      {topics.isPending || subject.isPending ? <LoadingBlock label="Loading topics…" /> : null}
      {subject.isError || topics.isError ? <ErrorBlock message={(subject.error ?? topics.error)?.message ?? 'Could not load topics.'} /> : null}
      {subject.data === null ? <EmptyBlock>This subject is unavailable.</EmptyBlock> : null}
      {subject.data && topics.isSuccess && !tree.length ? <EmptyBlock>No topics published yet.</EmptyBlock> : null}
      <TopicTree tree={tree} fileCounts={fileCounts} onOpen={(topic) => router.push({
        pathname: '/resource-topic/[topicId]',
        params: { topicId: topic.id, subjectId, title: topic.name },
      })} />
    </TutorScreen>
  );
}
