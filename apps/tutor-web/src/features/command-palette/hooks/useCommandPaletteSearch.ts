import { useQuery } from '@tanstack/react-query';
import { useDebounce } from '@/shared/hooks/useDebounce';
import { useAuthStore } from '@/shared/lib/supabase/auth';
import { searchCommandPaletteEntities } from '../api/search';

export function useCommandPaletteSearch({
  search,
  enabled = true,
}: { search: string; enabled?: boolean }) {
  const tutorId = useAuthStore((state) => state.user?.id);
  const debouncedSearch = useDebounce(search, 250);
  const trimmedSearch = debouncedSearch.trim();
  const canSearch = enabled && Boolean(tutorId) && search.trim().length >= 2;
  const pendingSearch = canSearch && search.trim() !== trimmedSearch;
  const shouldSearch = canSearch && !pendingSearch;

  const query = useQuery({
    queryKey: ['tutor-command-palette-search', tutorId, trimmedSearch],
    queryFn: () => searchCommandPaletteEntities(trimmedSearch),
    enabled: shouldSearch,
    staleTime: 30_000,
  });

  return {
    results: shouldSearch && !pendingSearch ? query.data ?? [] : [],
    isLoading: pendingSearch || (shouldSearch && query.isLoading),
    hasError: shouldSearch && !pendingSearch && query.isError,
    retry: query.refetch,
  };
}
