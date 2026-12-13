import { useQuery } from '@tanstack/react-query';
import { useDebounce } from '@/shared/hooks/useDebounce';
import { useAuthStore } from '@/shared/lib/supabase/auth';
import { getEntitySearchTypes, shouldRunEntitySearch } from '../utils/entitySearchTypes';
import { searchCommandPaletteEntities } from '../api/search';
import type { UseCommandPaletteSearchOptions } from '../types';

export function useCommandPaletteSearch({
  search,
  enabled = true,
  selectedFilters,
  allFilterTypes,
}: UseCommandPaletteSearchOptions) {
  const tutorId = useAuthStore((state) => state.user?.id);
  const debouncedSearch = useDebounce(search, 250);
  const trimmedSearch = debouncedSearch.trim();
  const entitySearchTypes = getEntitySearchTypes(selectedFilters, allFilterTypes, search);
  const canSearchEntities = shouldRunEntitySearch(selectedFilters, allFilterTypes, search);
  const canSearch = enabled && Boolean(tutorId) && canSearchEntities && search.trim().length >= 2;
  const pendingSearch = canSearch && search.trim() !== trimmedSearch;
  const shouldSearch = canSearch && !pendingSearch;

  const query = useQuery({
    queryKey: ['tutor-command-palette-search', tutorId, trimmedSearch, entitySearchTypes],
    queryFn: () => searchCommandPaletteEntities(trimmedSearch, entitySearchTypes),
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
