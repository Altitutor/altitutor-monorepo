import { useEffect, useState } from 'react';

export function useDebouncedSearch(search: string) {
  const trimmed = search.trim();
  const [debounced, setDebounced] = useState(trimmed);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(trimmed), 250);
    return () => clearTimeout(timer);
  }, [trimmed]);
  return { trimmed, debounced, ready: trimmed === debounced };
}
