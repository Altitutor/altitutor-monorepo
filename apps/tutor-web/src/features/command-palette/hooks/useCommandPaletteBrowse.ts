import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useDebounce } from '@/shared/hooks/useDebounce';
import { useAuthStore } from '@/shared/lib/supabase/auth';
import { browsePaletteResources, getSubjectTopics } from '../api/browse';
import type { PaletteFrame } from '../model';

export function useCommandPaletteBrowse(current: PaletteFrame | undefined, search: string, enabled: boolean) {
  const tutorId = useAuthStore((state) => state.user?.id);
  const queryClient = useQueryClient();
  const debouncedSearch = useDebounce(search.trim(), 200);
  const subjectId = current && current.type !== 'category' ? current.subject.id : undefined;
  const topicId = current?.type === 'topic' ? current.topic.id : undefined;
  const pendingSearch = search.trim() !== debouncedSearch;
  const query = useInfiniteQuery({
    queryKey: ['tutor-command-palette-browse', tutorId, subjectId, topicId, debouncedSearch],
    queryFn: ({ pageParam }) => {
      if (!current) throw new Error('A search scope is required');
      const topics = subjectId && debouncedSearch
        ? queryClient.fetchQuery({
          queryKey: ['tutor-command-palette-topics', tutorId, subjectId],
          queryFn: () => getSubjectTopics(subjectId),
          staleTime: 30_000,
        })
        : null;
      return browsePaletteResources(current, debouncedSearch, pageParam, topics);
    },
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextOffset,
    enabled: enabled && Boolean(tutorId && current) && !pendingSearch,
    staleTime: 30_000,
  });
  return {
    results: !tutorId || pendingSearch ? [] : query.data?.pages.flatMap((page) => page.results) ?? [],
    isLoading: pendingSearch || query.isLoading || query.isFetchingNextPage,
    hasError: !pendingSearch && query.isError,
    loadMore: query.hasNextPage && !query.isFetching && !pendingSearch ? query.fetchNextPage : undefined,
    retry: query.refetch,
  };
}
