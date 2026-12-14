import { useMemo } from 'react';
import type { CommandPalettePage } from '../config/commandPalette.config';
import type { TutorCommandPaletteEntityResult } from '../types';
import {
  filterAndSortPages,
  groupItemsByType,
  type CommandPaletteItem,
} from '../utils/filtering';

export type { CommandPaletteItem };

interface UseCommandPaletteFilteringOptions {
  pages: CommandPalettePage[];
  entityResults: TutorCommandPaletteEntityResult[];
  searchQuery: string;
  entityTypeMapping: Record<string, string>;
  entityTypes: Record<string, { label: string }>;
}

export function useCommandPaletteFiltering({
  pages,
  entityResults,
  searchQuery,
  entityTypeMapping,
  entityTypes,
}: UseCommandPaletteFilteringOptions) {
  const filteredPages = useMemo(
    () => filterAndSortPages(pages, searchQuery),
    [pages, searchQuery],
  );

  const allItems: CommandPaletteItem[] = useMemo(() => {
    const items: CommandPaletteItem[] = [];

    filteredPages.forEach((page) => {
      items.push({ type: 'page', ...page });
    });

    entityResults.forEach((result) => {
      items.push({ type: 'entity', result });
    });

    return items;
  }, [filteredPages, entityResults]);

  const groupedItems = useMemo(
    () => groupItemsByType(allItems, searchQuery, entityTypeMapping, entityTypes),
    [allItems, searchQuery, entityTypeMapping, entityTypes],
  );

  const displayItems = useMemo(
    () => groupedItems.flatMap((group) => group.items),
    [groupedItems],
  );

  return {
    filteredPages,
    allItems,
    groupedItems,
    displayItems,
  };
}
