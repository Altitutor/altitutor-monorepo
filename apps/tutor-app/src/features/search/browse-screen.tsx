import { getResourceSubjectNavLabel, getTutorTopicAncestors } from '@altitutor/shared';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Keyboard, Text } from 'react-native';

import { Card, EmptyBlock, ErrorBlock, LoadingBlock, SectionTitle, TappableRow, TutorScreen } from '@/components/tutor-ui';
import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';
import { useAuth } from '@/providers/auth-provider';

import { browseSubject, browseSubjects, browseSubjectTopics, browseTopicFiles } from './browse-api';
import { SearchField, SearchResultRow } from './search-controls';
import { browseFileItem, browseSubjectItem, browseTopics, searchScopes, topicLabel, type SearchItem } from './search-model';
import { useDebouncedSearch } from './use-debounced-search';

const topicPageSize = 30;

export default function SearchBrowseScreen() {
  const { category: selectedCategory, subjectId, topicId } = useLocalSearchParams<{ category?: string; subjectId?: string; topicId?: string }>();
  const category = selectedCategory === 'files' ? 'files' : 'subjects';
  const router = useRouter();
  const theme = useTheme();
  const { session } = useAuth();
  const tutorId = session?.user.id;
  const [search, setSearch] = useState('');
  const [topicLimit, setTopicLimit] = useState(topicPageSize);
  const { trimmed, debounced, ready } = useDebouncedSearch(search);

  const subjects = useInfiniteQuery({
    queryKey: ['tutor-search-subjects', tutorId, debounced],
    queryFn: ({ pageParam, signal }) => browseSubjects(debounced, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextOffset,
    enabled: Boolean(tutorId && !subjectId && ready),
    staleTime: 30_000,
  });
  const subject = useQuery({
    queryKey: ['tutor-search-subject', tutorId, subjectId],
    queryFn: ({ signal }) => subjectId ? browseSubject(subjectId, signal) : null,
    enabled: Boolean(tutorId && subjectId),
    staleTime: 30_000,
  });
  const topics = useQuery({
    queryKey: ['tutor-search-subject-topics', tutorId, subjectId],
    queryFn: ({ signal }) => subjectId ? browseSubjectTopics(subjectId, signal) : [],
    enabled: Boolean(tutorId && subject.data),
    staleTime: 30_000,
  });
  const currentTopic = topics.data?.find((topic) => topic.id === topicId && topic.code);
  const files = useInfiniteQuery({
    queryKey: ['tutor-search-topic-files', tutorId, currentTopic?.id, debounced],
    queryFn: ({ pageParam, signal }) => currentTopic
      ? browseTopicFiles(currentTopic.id, debounced, pageParam, signal)
      : { rows: [], nextOffset: undefined },
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextOffset,
    enabled: Boolean(tutorId && currentTopic && ready),
    staleTime: 30_000,
  });

  const subjectData = subject.data;
  const categoryLabel = searchScopes[category];
  const subjectLabel = subjectData ? getResourceSubjectNavLabel(subjectData) : 'Subject';
  const title = currentTopic ? topicLabel(currentTopic) : topicId ? 'Topic' : subjectId ? subjectLabel : categoryLabel;
  const subjectParents = [categoryLabel, subjectLabel];
  const ancestors = currentTopic && subjectId
    ? getTutorTopicAncestors(new Map(topics.data?.map((topic) => [topic.id, topic])), subjectId, currentTopic.parent_id, currentTopic.id).map(topicLabel)
    : [];
  const parentLabels = currentTopic ? [...subjectParents, ...ancestors] : [categoryLabel];
  const subjectItems = ready ? (subjects.data?.pages.flatMap((page) => page.rows.map((row) => browseSubjectItem(row, category))) ?? []) : [];
  const currentTopicId = currentTopic?.id;
  const topicItems = subjectData && topics.data && (!topicId || currentTopicId)
    ? browseTopics(topics.data, currentTopicId ?? null, subjectData, category, trimmed)
    : [];
  const fileItems = subjectData && currentTopic && ready
    ? files.data?.pages.flatMap((page) => page.rows.map((row) => browseFileItem(row, subjectData, [...parentLabels, title]))) ?? []
    : [];
  const initialLoading = subjectId
    ? subject.isPending || (Boolean(subject.data) && topics.isPending) || (Boolean(currentTopic) && (!ready || files.isPending))
    : !ready || subjects.isPending;
  const error = subjectId ? subject.error ?? topics.error ?? (ready ? files.error : null) : ready ? subjects.error : null;
  const unavailable = subject.data === null || Boolean(topicId && topics.isSuccess && !currentTopic);
  const moreTopics = topicItems.length > topicLimit;
  const hasMore = moreTopics || (ready && (subjectId ? currentTopic && files.hasNextPage : subjects.hasNextPage));
  const loadingMore = subjectId ? files.isFetchingNextPage : subjects.isFetchingNextPage;
  const empty = !subjectItems.length && !topicItems.length && !fileItems.length && !hasMore;

  function openItem(item: SearchItem) {
    Keyboard.dismiss();
    if (item.destination.href) router.push(item.destination.href);
  }

  return (
    <TutorScreen title={title} largeTitle={false}>
      <SearchField value={search} onChange={(value) => { setSearch(value); setTopicLimit(topicPageSize); }} placeholder={`Search ${title}`} />
      {subjectId && subject.data ? <Text style={{ color: theme.textSecondary, fontSize: 14 }}>{parentLabels.join(' › ')}</Text> : null}
      {initialLoading && empty ? <LoadingBlock label="Loading search results…" /> : null}
      {error ? <ErrorBlock message={error instanceof Error ? error.message : 'Could not search tutor resources.'} /> : null}
      {unavailable ? <EmptyBlock>This folder is unavailable.</EmptyBlock> : null}
      {!initialLoading && !error && !unavailable && empty ? <EmptyBlock>{trimmed ? 'No results found.' : 'There are no items in this folder.'}</EmptyBlock> : null}
      {subjectItems.length > 0 ? <ResultCard items={subjectItems} onOpen={openItem} /> : null}
      {topicItems.length > 0 ? <>
        <SectionTitle>Topics</SectionTitle>
        <ResultCard items={topicItems.slice(0, topicLimit)} onOpen={openItem} />
      </> : null}
      {fileItems.length > 0 ? <>
        <SectionTitle>Files</SectionTitle>
        <ResultCard items={fileItems} onOpen={openItem} />
      </> : null}
      {hasMore ? <Card>
        <TappableRow title={loadingMore ? 'Loading more…' : 'Load more'} onPress={loadingMore ? undefined : withHaptic(() => {
          if (moreTopics) setTopicLimit((limit) => limit + topicPageSize);
          if (ready && currentTopic && files.hasNextPage) void files.fetchNextPage();
          else if (ready && !subjectId && subjects.hasNextPage) void subjects.fetchNextPage();
        })} />
      </Card> : null}
      {subject.data && !unavailable && (!topicId || currentTopic) && !trimmed ? <Card>
        <TappableRow title={currentTopic ? 'Open topic' : 'Open subject'} onPress={withHaptic(() => {
          if (currentTopic) router.push({ pathname: '/resource-topic/[topicId]', params: { topicId: currentTopic.id } });
          else if (subjectId) router.push({ pathname: '/resource-subject/[subjectId]', params: { subjectId } });
        })} />
      </Card> : null}
    </TutorScreen>
  );
}

function ResultCard({ items, onOpen }: { items: SearchItem[]; onOpen: (item: SearchItem) => void }) {
  return <Card divided>{items.map((item) => <SearchResultRow key={item.id} item={item} onPress={() => onOpen(item)} />)}</Card>;
}
