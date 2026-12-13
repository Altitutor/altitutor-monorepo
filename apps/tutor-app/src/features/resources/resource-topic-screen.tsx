import { buildTopicTree, flattenTopicsDfs } from '@altitutor/shared';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useNavigation, useRoute, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo } from 'react';
import { Text } from 'react-native';

import { EmptyBlock, ErrorBlock, LoadingBlock, TutorScreen } from '@/components/tutor-ui';
import { useTheme } from '@/hooks/use-theme';

import { ResourceFileGrid } from './resource-file-grid';
import { useResourceTopicFiles, useResourceTopics } from './resource-hooks';
import { setRouteParams, useTopicNavigation } from './resource-navigation';
import { ResourceToolbar } from './resource-toolbar';
import { getResourceTopic } from './resources-api';
import { topicBreadcrumb } from './topic-path';

export default function ResourceTopicScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const route = useRoute();
  const navigationRef = useTopicNavigation();
  const theme = useTheme();
  const { topicId, subjectId: subjectParam, title: titleParam } = useLocalSearchParams<{ topicId: string; subjectId?: string; title?: string }>();
  const topic = useQuery({ queryKey: ['tutor-resource-topic', topicId], queryFn: () => getResourceTopic(topicId) });
  const subjectId = topic.data?.subject_id ?? subjectParam;
  const files = useResourceTopicFiles(topicId);
  const topics = useResourceTopics(subjectId);
  const tree = useMemo(() => buildTopicTree(topics.data ?? []), [topics.data]);
  const ordered = useMemo(() => flattenTopicsDfs(tree), [tree]);
  const index = ordered.findIndex((entry) => entry.id === topicId);
  const previous = index > 0 ? ordered[index - 1] : null;
  const next = index >= 0 ? ordered[index + 1] : null;
  const breadcrumb = useMemo(() => topicBreadcrumb(tree, topicId), [tree, topicId]);
  const title = topic.data?.name || topic.data?.code || titleParam || 'Topic';
  const error = topic.error ?? files.error ?? topics.error;

  const openTopic = useCallback((entry: { id: string; name: string }) => {
    if (!subjectId) return;
    setRouteParams(navigation, route.key, { topicId: entry.id, title: entry.name, subjectId });
  }, [navigation, route.key, subjectId]);

  useEffect(() => {
    if (!subjectId) return;
    const current = { subjectId, topicId, tree, jump: openTopic };
    navigationRef.current = current;
    return () => {
      if (navigationRef.current === current) navigationRef.current = null;
    };
  }, [navigationRef, openTopic, subjectId, topicId, tree]);

  return (
    <>
      <TutorScreen title={title} largeTitle={false}>
        {topic.isPending || files.isPending ? <LoadingBlock label="Loading files…" /> : null}
        {error ? <ErrorBlock message={error.message} /> : null}
        {topic.data === null ? <EmptyBlock>This topic is unavailable.</EmptyBlock> : null}
        {breadcrumb.length > 1 ? (
          <Text selectable style={{ color: theme.textSecondary, fontSize: 14, lineHeight: 20 }}>
            {breadcrumb.map((entry) => entry.name === entry.code ? entry.name : [entry.code, entry.name].filter(Boolean).join(' ')).join('  ›  ')}
          </Text>
        ) : null}
        {topic.data && files.data?.length === 0 ? <EmptyBlock>No resources available.</EmptyBlock> : null}
        {files.data ? (
          <ResourceFileGrid files={files.data} onOpen={(file) => router.push({
            pathname: '/resource-file/[fileId]',
            params: { fileId: file.id, topicId, title: file.filename },
          })} />
        ) : null}
      </TutorScreen>
      {subjectId && index >= 0 ? (
        <ResourceToolbar
          previous={() => previous && openTopic(previous)}
          next={() => next && openTopic(next)}
          previousDisabled={!previous}
          nextDisabled={!next}
          onNavigator={() => router.push('/topic-navigator')}
          previousLabel="Previous topic"
          nextLabel="Next topic"
          navigatorLabel="Topic navigator"
        />
      ) : null}
    </>
  );
}
