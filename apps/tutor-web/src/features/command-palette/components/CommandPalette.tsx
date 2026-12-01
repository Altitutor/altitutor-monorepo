'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ChevronRight, ExternalLink, Loader2, X, type LucideIcon } from 'lucide-react';
import { Button, Input, SearchFromDropdown } from '@altitutor/ui';
import { focusCommandPaletteInput, type TutorSubjectSummary } from '@altitutor/shared';
import { cn } from '@/shared/utils';
import {
  tutorBtnIconOutline,
  tutorToolbarSearchContainerClassName,
  tutorToolbarSearchInputClassName,
} from '@/shared/lib/tutor-visual';
import { getResourceTypeIcon } from '@/features/resources/lib/resource-type-icons';
import { entityTypes } from '../config/commandPalette.config';
import { getEffectiveEntityFilters } from '../utils/entitySearchTypes';
import { getEntityDisplayText } from '../utils/entityFormatters';
import { useCommandPaletteBrowse } from '../hooks/useCommandPaletteBrowse';
import { useCommandPaletteSearch } from '../hooks/useCommandPaletteSearch';
import { useCommandPaletteFiltering } from '../hooks/useCommandPaletteFiltering';
import { useCommandPalettePages } from '../hooks/useCommandPalettePages';
import { frameLabel, getEntityScope, resourceCategories, resourceScopeHref, type PaletteFrame } from '../model';
import type { TutorCommandPaletteEntityResult } from '../types';
import type { FilterType } from '../utils/filtering';
import { PaletteItem } from './PaletteItem';

const ENTITY_TYPE_MAPPING = {
  subject: 'subjects',
  topic: 'topics',
  file: 'files',
  flashcards: 'flashcards',
  class: 'classes',
} satisfies Record<TutorCommandPaletteEntityResult['type'], string>;

const FILTER_OPTIONS = [
  { value: 'page', label: 'Pages' },
  { value: 'subject', label: 'Subjects' },
  { value: 'file', label: 'Files' },
  { value: 'flashcards', label: 'Flashcards' },
  { value: 'class', label: 'Classes' },
] satisfies Array<{ value: FilterType; label: string }>;

const ALL_FILTERS = FILTER_OPTIONS.map<FilterType>((option) => option.value);

interface PaletteRow {
  id: string;
  title: string;
  icon: LucideIcon;
  subject?: TutorSubjectSummary;
  parents?: string[];
  subtitle?: string | null;
  opensScope?: boolean;
  select: () => void;
}

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onEntitySelected?: (type: string, id: string) => void;
}

export function CommandPalette({ isOpen, onClose, onEntitySelected }: CommandPaletteProps) {
  const router = useRouter();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const [frames, setFrames] = useState<PaletteFrame[]>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(0);
  const [filters, setFilters] = useState<FilterType[]>(ALL_FILTERS);
  const current = frames.at(-1);
  const query = search.trim();
  const allPages = useCommandPalettePages();
  const globalSearch = useCommandPaletteSearch({
    search,
    enabled: isOpen && !current,
    selectedFilters: filters,
    allFilterTypes: ALL_FILTERS,
  });
  const browse = useCommandPaletteBrowse(current, search, isOpen);
  const activeSearch = current ? browse : globalSearch;
  const { displayItems } = useCommandPaletteFiltering({
    pages: allPages,
    entityResults: globalSearch.results,
    searchQuery: search,
    selectedFilters: getEffectiveEntityFilters(filters, search),
    entityTypeMapping: ENTITY_TYPE_MAPPING,
    entityTypes,
  });

  useEffect(() => {
    if (!isOpen) return;
    setFrames([]);
    setSearch('');
    setSelected(0);
    setFilters(ALL_FILTERS);
    const isMobileSheet = window.matchMedia('(max-width: 767px)').matches;
    focusCommandPaletteInput(inputRef.current, isMobileSheet ? { delaysMs: [350] } : undefined);
  }, [isOpen]);

  function enter(next: PaletteFrame[]) {
    setFrames(next);
    setSearch('');
    setSelected(0);
    inputRef.current?.focus();
    resultsRef.current?.scrollTo?.(0, 0);
  }

  function open(href: string) {
    onClose();
    router.push(href);
  }

  function entityRow(result: TutorCommandPaletteEntityResult): PaletteRow {
    const scope = getEntityScope(result);
    const config = entityTypes[ENTITY_TYPE_MAPPING[result.type]];
    const { title, subtitle } = getEntityDisplayText(result);
    const category = result.type === 'topic' || result.type === 'file' ? 'Files' : config.label;
    const subject = result.type === 'subject' ? result.data : result.type === 'class' ? undefined : result.data.subject;

    return {
      id: `${result.type}-${result.id}`,
      title,
      subtitle,
      subject,
      icon: result.type === 'file' ? getResourceTypeIcon(result.data.type) : config.icon,
      parents: [...(current ? [] : [category]), ...result.parents.map(frameLabel)],
      opensScope: Boolean(scope),
      select: () => {
        if (scope) {
          const root = result.type === 'topic' ? resourceCategories[1] : resourceCategories[0];
          enter([...(current ? frames : [root]), ...result.parents, scope]);
        } else if (result.type === 'class') {
          onClose();
          onEntitySelected?.('class', result.id);
        } else {
          open(result.href);
        }
      },
    };
  }

  const rows: PaletteRow[] = [];
  if (!current) {
    for (const category of resourceCategories) {
      if (!category.label.toLowerCase().includes(query.toLowerCase())) continue;
      rows.push({
        id: category.label,
        title: category.label,
        icon: entityTypes[category.label === 'Subjects' ? 'subjects' : 'files'].icon,
        opensScope: true,
        select: () => enter([category]),
      });
    }
    for (const item of displayItems) {
      rows.push(item.type === 'entity' ? entityRow(item.result) : {
        id: `page-${item.id}`,
        title: item.title,
        icon: item.icon,
        parents: query ? ['Pages'] : [],
        select: () => open(item.href),
      });
    }
  } else {
    if (current.type !== 'category' && !query) {
      rows.push({
        id: 'open-current',
        title: current.type === 'subject' ? 'Open subject' : 'Open topic',
        icon: ExternalLink,
        select: () => open(resourceScopeHref(current)),
      });
    }
    rows.push(...browse.results.map(entityRow));
  }

  const activeIndex = Math.min(selected, Math.max(0, rows.length - 1));

  function handleSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Backspace' && !search && current) {
      event.preventDefault();
      enter(frames.slice(0, -1));
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!rows.length) return;
      const nextIndex = (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      setSelected(nextIndex);
      document.getElementById(`${listId}-${nextIndex}`)?.scrollIntoView?.({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      rows[activeIndex]?.select();
    }
  }

  if (!isOpen) return null;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        // A portalled filter menu owns its own Escape handling.
        if (!event.currentTarget.contains(event.target as Node)) return;
        event.preventDefault();
        event.stopPropagation();
        if (current) enter(frames.slice(0, -1));
        else onClose();
      }}
    >
      <div className="shrink-0 border-b px-3 py-3">
        {current && (
          <nav aria-label="Search scope" className="mb-2 flex flex-wrap items-center gap-1 text-xs">
            <button type="button" className="rounded px-1.5 py-1 text-muted-foreground hover:bg-muted" onClick={() => enter([])}>
              Search
            </button>
            {frames.map((frame, index) => (
              <span key={index} className="inline-flex items-center gap-1">
                <ChevronRight aria-hidden="true" className="h-3 w-3 text-muted-foreground" />
                <button
                  type="button"
                  aria-current={index === frames.length - 1 ? 'location' : undefined}
                  className="rounded px-1.5 py-1 text-muted-foreground hover:bg-muted aria-[current=location]:font-medium aria-[current=location]:text-foreground"
                  onClick={() => enter(frames.slice(0, index + 1))}
                >
                  {frameLabel(frame)}
                </button>
              </span>
            ))}
          </nav>
        )}
        <div className="flex items-center gap-2">
          {current && (
            <Button type="button" variant="ghost" size="icon" aria-label="Back one menu" onClick={() => enter(frames.slice(0, -1))}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
          )}
          <div className={cn('flex min-w-0 flex-1 items-center', tutorToolbarSearchContainerClassName)}>
            {!current && (
              <SearchFromDropdown
                options={FILTER_OPTIONS}
                value={filters}
                onValueChange={(values) => {
                  setFilters(values as FilterType[]);
                  setSelected(0);
                }}
                menuLabel="Search in"
                allSelectedLabel="All types"
                partialSelectedSuffix="types"
                menuContentClassName="z-[110]"
                modal={false}
              />
            )}
            <Input
              ref={inputRef}
              type="search"
              role="combobox"
              aria-label="Search pages and resources"
              aria-expanded
              aria-autocomplete="list"
              aria-controls={listId}
              aria-activedescendant={rows.length ? `${listId}-${activeIndex}` : undefined}
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder={current ? `Search ${frameLabel(current)}…` : 'Search or try 12CHEM 2.2 for a topic/file…'}
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setSelected(0);
                resultsRef.current?.scrollTo?.(0, 0);
              }}
              onKeyDown={handleSearchKey}
              className={cn(
                'h-full min-w-0 flex-1 border-0 bg-transparent px-2 text-base shadow-none focus-visible:ring-0 focus-visible:ring-offset-0 md:text-sm',
                tutorToolbarSearchInputClassName,
              )}
            />
            {activeSearch.isLoading && (
              <Loader2 aria-label="Searching" className="mr-2 h-4 w-4 shrink-0 animate-spin opacity-50" />
            )}
          </div>
          <Button type="button" variant="ghost" size="icon" onClick={onClose} className={tutorBtnIconOutline} aria-label="Close search">
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div ref={resultsRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 py-2">
        {activeSearch.hasError && (
          <div role="alert" className="px-4 py-2 text-sm text-destructive">
            Search results could not be loaded.{' '}
            <button type="button" className="underline" onClick={() => void activeSearch.retry()}>Retry</button>
          </div>
        )}
        {!rows.length && !activeSearch.isLoading && !activeSearch.hasError && (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            {!current && query.length === 1 ? 'Type at least 2 characters to search resources' : 'No results found'}
          </p>
        )}
        <div id={listId} role="listbox" aria-label="Search results" aria-busy={activeSearch.isLoading}>
          {rows.map((row, index) => (
            <PaletteItem
              key={row.id}
              {...row}
              id={`${listId}-${index}`}
              selected={index === activeIndex}
              search={search}
              onMouseEnter={() => setSelected(index)}
            />
          ))}
        </div>
        {current && browse.loadMore && (
          <Button type="button" variant="ghost" className="w-full" onClick={() => {
            inputRef.current?.focus();
            void browse.loadMore?.();
          }}>
            Show more
          </Button>
        )}
      </div>

      <div className="hidden shrink-0 items-center justify-between border-t border-black/[0.06] px-4 py-2 text-xs text-muted-foreground dark:border-white/10 md:flex">
        <span>Navigate with ↑↓, select with Enter</span>
        <span>{current ? 'Press Esc to go back' : 'Press Esc to close'}</span>
      </div>
    </div>
  );
}
