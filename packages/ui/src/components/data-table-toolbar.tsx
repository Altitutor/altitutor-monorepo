"use client";

import {
  choiceFilterMatches,
  encodeViewConfig,
  getViewSettings,
  readViewSettings,
  type DisplaySettings,
  type SavedView,
} from "@altitutor/shared";
import { ToolbarSavedViews, useMatchingView } from "./toolbar-saved-views";
import type { ToolbarView } from "./toolbar-view";

import * as React from "react";
import { isTypingTarget, isVisibleShortcutTarget, keyboardPane, useKeyboardNavigation } from "./keyboard-navigation";
import { useMediaQuery } from "../hooks/use-media-query";
import {
  LayoutGrid,
  List,
  ArrowUp,
  ArrowDown,
  X,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import type {
  DataTableState,
  QuickFilter,
  DataTableFilterDefinition,
  DataTableSortOption,
  DataTableGroupByOption,
  DataTableColumnDefinition,
} from "@altitutor/shared";
import { useDebounce } from "@altitutor/shared/hooks";
import { Button } from "./button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip";
import { Input } from "./input";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { ToolbarSelectRow } from "./toolbar-select-row";
import { SearchableSelectInline } from "./searchable-select-inline";
export type { ToolbarFilterEditor, ToolbarFilterEditorContext } from "./toolbar-filters";
import { ToolbarAddFilter, ToolbarFilterPills, type ToolbarFilterChangeOptions } from "./toolbar-filters";
export type { ToolbarFilterChangeOptions } from "./toolbar-filters";
import type { ToolbarConditionFilters } from "./toolbar-filter-pill";
import {
  toolbarControlSelectedStyles,
  toolbarControlStyles,
  toolbarControlUnselectedStyles,
} from "../lib/toolbar-control-styles";
import { cn } from "../lib/cn";
import { useRemountPersistentState } from "../hooks/use-remount-persistent-state";
import {
  canResolveDefaultVisibleColumns,
  countColumnViewLayoutDiff,
  countVisibleColumnLayoutDiff,
  ensureAtLeastOneVisibleColumn,
  resolveDefaultVisibleColumns,
} from "../lib/column-view-layout";

const displayPillClassName = cn(
  "rounded-full border px-2.5 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
  toolbarControlStyles,
);

export interface DataTableToolbarProps {
  viewTarget?: string;
  filterStateAdapter?: {
    read: (stored: Record<string, unknown[]>) => Record<string, unknown[]>;
    write: (toolbar: Record<string, unknown[]>) => Record<string, unknown[]>;
  };
  displayInline?: boolean;
  hideViews?: boolean;
  editingSavedView?: boolean;
  dateFilterTimezone?: string;
  dateFilterTimezonesByLayout?: Record<string, string>;
  displayedViewLayout?: string;
  keepViewLayout?: boolean;
  reapplySelectedView?: boolean;
  columnHeading?: string;
  conditionFilters?: ToolbarConditionFilters;
  view?: ToolbarView;
  viewContent?: import("./toolbar-filters").ToolbarFilterEditor;
  seedScope?: string;
  includeSavedView?: (view: SavedView) => boolean;
  /** A page can retain its display preferences on navigation and still apply explicitly selected views. */
  autoApplyDefaultView?: boolean;
  defaultViewSettings?: DisplaySettings;
  countViewMatches?: (settings: DisplaySettings) => number | null;
  allowEmptyColumns?: boolean;
  groupByRequired?: boolean;
  groupByRequiredForLayout?: (layout: string | undefined) => boolean;
  state: DataTableState & { committedViewHref?: string; defaultViewSettings?: DisplaySettings };
  onSearchChange: (value: string) => void;
  onFiltersChange: (filters: Record<string, unknown[]>, options?: ToolbarFilterChangeOptions) => void;
  onSortChange: (field: string | null, direction: "asc" | "desc") => void;
  onGroupByChange: (field: string | null) => void;
  onVisibleColumnsChange: (columns: string[]) => void;
  onQuickFilterApply: (qf: QuickFilter) => void;
  onSavedViewSelect?: (view: SavedView, settings: DisplaySettings) => void;
  onSavedViewApply?: (view: SavedView) => void;
  activeViewId?: string;
  onReset: () => void;

  filterDefinitions?: DataTableFilterDefinition[];
  /** Show a choice filter as visibility pills in the given layout's Display panel. */
  displayChoiceFilter?: { key: string; label: string; layout: string };
  sortOptions?: DataTableSortOption[];
  groupByOptions?: DataTableGroupByOption[];
  groupByOptionsForLayout?: (layout: string | undefined) => DataTableGroupByOption[];
  columnDefinitions?: DataTableColumnDefinition[];
  /** Default visible columns; when omitted, derived from columnDefinitions.visibleByDefault when set */
  defaultVisibleColumns?: string[];
  quickFilters?: QuickFilter[];

  className?: string;
  rowClassName?: string;
  searchPlaceholder?: string;
  searchFromOptions?: DataTableSearchFromOption[];
  searchFromValue?: string[];
  onSearchFromChange?: (values: string[]) => void;
  searchContainerClassName?: string;
  searchInputClassName?: string;
  controlClassName?: string;
  isLoading?: boolean;
  filterSearchValues?: Record<string, string>;
  onFilterSearchChange?: (filterKey: string, value: string) => void;
  /** Optional content rendered at the bottom of the Filters dropdown (e.g. "Show deleted" toggle) */
  filterFooter?: React.ReactNode;
  /** When true, "Show deleted" is considered an active filter: button shows count and X clears it */
  showDeletedActive?: boolean;
  /** Called when the user clears the "Show deleted" filter (e.g. via the X button) */
  onClearShowDeleted?: () => void;
  /** Custom filter content for specific keys - renders inside DropdownMenuSub (e.g. SearchableSelectInline) */
  customFilterContent?: Record<
    string,
    import("./toolbar-filters").ToolbarFilterEditor
  >;
  /** When true, the search input is hidden (filters / view / sort remain) */
  hideSearch?: boolean;
  /** Optional content rendered inside the leading edge of the search field. Replaces the default search icon. */
  searchLeadingAccessory?: React.ReactNode;
  /** Optional content rendered beside the search input. */
  searchAccessory?: React.ReactNode;
  /** Icon-only controls for narrow panels (e.g. editor sidebars). */
  compact?: boolean;
  displayTooltip?: string;
  /** When true, search-from toggles appear in the View dropdown instead of beside the search field */
  searchFromInView?: boolean;
  /** Search-from options shown under the Question stems heading (after columns) */
  stemSearchFromOptions?: DataTableSearchFromOption[];
  /** Additional grouped search-from options for the View dropdown (used with searchFromInView) */
  searchFromViewGroups?: Array<{
    heading: string;
    options: DataTableSearchFromOption[];
  }>;
  /** Grouped column visibility sections (e.g. stem / question / answer option columns) */
  columnViewGroups?: DataTableColumnViewGroup[];
}

export interface DataTableColumnViewGroup {
  heading: string;
  columnDefinitions: DataTableColumnDefinition[];
  visibleColumns: string[];
  onVisibleColumnsChange: (columns: string[]) => void;
  /** Default visible columns for this group; when omitted, derived from columnDefinitions.visibleByDefault when set */
  defaultVisibleColumns?: string[];
}

export interface DataTableSearchFromOption {
  label: string;
  value: string;
}

export function DataTableToolbar(props: DataTableToolbarProps) {
  const {
    viewTarget,
    filterStateAdapter,
    displayInline = false,
    hideViews = false,
    state,
    conditionFilters,
    columnHeading = "Show columns",
    view,
    viewContent,
    allowEmptyColumns = false,
    groupByRequired: staticGroupByRequired = false,
    onSearchChange,
    onFiltersChange,
    onSortChange,
    onGroupByChange,
    onVisibleColumnsChange,
    onQuickFilterApply,
    filterDefinitions: allFilterDefinitions = [],
    displayChoiceFilter,
    sortOptions = [],
    groupByOptions: staticGroupByOptions = [],
    columnDefinitions = [],
    defaultVisibleColumns,
    quickFilters = [],
    className,
    rowClassName,
    searchPlaceholder = "Search...",
    searchFromOptions = [],
    searchFromValue,
    onSearchFromChange,
    searchContainerClassName,
    searchInputClassName,
    controlClassName,
    onFilterSearchChange,
    filterFooter,
    showDeletedActive = false,
    onClearShowDeleted,
    customFilterContent = {},
    hideSearch = false,
    searchLeadingAccessory,
    searchAccessory,
    compact: compactProp = false,
    displayTooltip,
    searchFromViewGroups,
    columnViewGroups = [],
  } = props;
  const groupByRequired = props.groupByRequiredForLayout?.(view?.value) ?? staticGroupByRequired;
  const groupByOptions = props.groupByOptionsForLayout?.(view?.value) ?? staticGroupByOptions;
  const displayChoiceDefinition =
    displayChoiceFilter && (!view || view.value === displayChoiceFilter.layout)
      ? allFilterDefinitions.find(({ key }) => key === displayChoiceFilter.key)
      : undefined;
  const displayChoiceKey = displayChoiceDefinition?.key;
  const displayChoiceOperatorKey = displayChoiceKey && `${displayChoiceKey}__operator`;
  const filterDefinitions = displayChoiceKey
    ? allFilterDefinitions.filter(({ key }) => key !== displayChoiceKey)
    : allFilterDefinitions;
  const widePane = useMediaQuery("(min-width: 768px)", !compactProp);
  const [narrowToolbar, setNarrowToolbar] = React.useState<boolean>();
  const compact = compactProp || (narrowToolbar ?? !widePane);
  const [searchOpen, setSearchOpen] = React.useState(false);
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const [searchValue, setSearchValue] = React.useState(state.search);
  const debouncedSearch = useDebounce(searchValue, 300);
  const prevStateSearchRef = React.useRef(state.search);
  const isInternalUpdateRef = React.useRef(false);
  const onSearchChangeRef = React.useRef(onSearchChange);
  onSearchChangeRef.current = onSearchChange;
  const filterPersistenceKey = `data-table-toolbar:filters:${viewTarget ?? quickFilters[0]?.target_entity ?? ""}:${displayInline ? "draft" : "live"}:${typeof window === "undefined" ? "" : window.location.pathname}`;
  const [filterOpen, setFilterOpen] = useRemountPersistentState(
    filterPersistenceKey,
    false,
  );

  const keyboardEnabled = useKeyboardNavigation();
  const toolbarRef = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const root = toolbarRef.current;
    if (!root || compactProp || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const width = root.clientWidth;
      setNarrowToolbar(width > 0 ? width < 768 : undefined);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [compactProp, displayInline]);
  const [filterRequested, setFilterRequested] = React.useState(false);
  React.useEffect(() => {
    if (!keyboardEnabled || displayInline) return;
    const keydown = (event: KeyboardEvent) => {
      const root = toolbarRef.current;
      const pane = keyboardPane();
      if (!root || event.defaultPrevented || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.shiftKey || !isVisibleShortcutTarget(root)) return;
      if (pane.matches('[role="dialog"],[role="menu"],[role="alertdialog"]') || !pane.contains(root)) return;
      const collection = document.activeElement?.closest('[data-keyboard-collection]');
      const owner = collection ?? pane;
      if ([...owner.querySelectorAll<HTMLElement>('[data-shortcut-toolbar]')].find(isVisibleShortcutTarget) !== root) return;
      const key = event.key.toLowerCase();
      if (event.altKey && (event.code === 'KeyF' || key === 'f' || key === 'ƒ') && !hideSearch) {
        event.preventDefault(); setSearchOpen(true); return;
      }
      if (event.altKey || isTypingTarget(event.target)) return;
      if (key === 'f' && (filterDefinitions.length || conditionFilters?.fields.length)) {
        event.preventDefault(); setFilterRequested(true); setFilterOpen(true);
      } else if (/^[1-9]$/.test(key)) {
        const view = root.querySelector<HTMLButtonElement>(`[data-shortcut-view="${key}"]`);
        if (view) { event.preventDefault(); view.click(); }
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  });


  // Sync internal search state with prop state (e.g. if cleared from outside)
  // Only sync when state.search changes externally, not during local typing
  React.useEffect(() => {
    // Skip sync if this update came from our own debounced callback
    if (isInternalUpdateRef.current) {
      isInternalUpdateRef.current = false;
      prevStateSearchRef.current = state.search;
      return;
    }

    // Only update if state.search changed from an external source
    if (state.search !== prevStateSearchRef.current) {
      setSearchValue(state.search);
      prevStateSearchRef.current = state.search;
    }
  }, [state.search]);

  // Push debounced local search to parent. Keep the callback in a ref so URL-driven
  // parent identity churn (common on tab switches) cannot re-fire this effect and
  // fight an external reset into an update-depth loop.
  React.useEffect(() => {
    if (debouncedSearch === state.search) return;
    isInternalUpdateRef.current = true;
    onSearchChangeRef.current(debouncedSearch);
  }, [debouncedSearch, state.search]);

  const effectiveActiveFilterCount =
    filterDefinitions.filter((definition) =>
      [
        definition.key,
        definition.minKey,
        definition.maxKey,
        definition.fromKey,
        definition.toKey,
      ].some((key) => key && state.filters[key]?.length),
    ).length +
    (conditionFilters?.value.length ?? 0) +
    (showDeletedActive ? 1 : 0);
  const [clearVersion, setClearVersion] = React.useState(0);
  const handleClearAllFilters = () => {
    setClearVersion((version) => version + 1);
    onClearShowDeleted?.();
    onFiltersChange(
      Object.fromEntries(
        Object.entries(state.filters).filter(
          ([key]) => key === displayChoiceKey || key === displayChoiceOperatorKey,
        ),
      ),
    );
    conditionFilters?.onChange([]);
  };
  const filtersProps = {
    definitions: filterDefinitions,
    filters: state.filters,
    onChange: onFiltersChange,
    conditions: conditionFilters,
    customContent: customFilterContent,
    onSearchChange: onFilterSearchChange,
    persistenceKey: filterPersistenceKey,
    clearVersion,
    editingSavedView: props.editingSavedView,
    dateFilterTimezone: props.dateFilterTimezone,
  };

  const activeSearchFromValues =
    searchFromValue ?? searchFromOptions.map((option) => option.value);
  const searchFromEnabled =
    searchFromOptions.length > 1 && !!onSearchFromChange;
  const searchFromSummary = (() => {
    if (activeSearchFromValues.length === searchFromOptions.length)
      return "All fields";
    if (activeSearchFromValues.length === 1) {
      return (
        searchFromOptions.find(
          (option) => option.value === activeSearchFromValues[0],
        )?.label ?? "Search from"
      );
    }
    return `${activeSearchFromValues.length} fields`;
  })();

  const toggleSearchFromValue = (value: string) => {
    if (!onSearchFromChange) return;
    const next = activeSearchFromValues.includes(value)
      ? activeSearchFromValues.length === 1
        ? activeSearchFromValues
        : activeSearchFromValues.filter((item) => item !== value)
      : [...activeSearchFromValues, value];
    onSearchFromChange(next);
  };

  const labelClass = compact ? "sr-only" : "hidden md:inline";
  const controlBtnClass = (extra?: string) =>
    cn(compact ? "size-9 p-0" : "h-10", controlClassName, extra);
  const iconClass = (extra?: string) =>
    cn("h-4 w-4 shrink-0", !compact && "md:mr-2", extra);

  const searchFromViewGroupsResolved =
    searchFromViewGroups ??
    (searchFromOptions.length > 0
      ? [{ heading: "Search in", options: searchFromOptions }]
      : []);

  const resolvedDefaultVisibleColumns =
    defaultVisibleColumns ?? state.defaultVisibleColumns;

  const handleVisibleColumnsChange = React.useCallback(
    (columns: string[]) => {
      onVisibleColumnsChange(
        allowEmptyColumns
          ? columns
          : ensureAtLeastOneVisibleColumn(
              columns,
              columnDefinitions.map((column) => column.key),
            ),
      );
    },
    [allowEmptyColumns, columnDefinitions, onVisibleColumnsChange],
  );

  const viewLayoutChangeCount = React.useMemo(() => {
    if (columnViewGroups.length > 0) {
      return countColumnViewLayoutDiff(columnViewGroups);
    }
    if (columnDefinitions.length === 0) {
      return 0;
    }
    if (
      !canResolveDefaultVisibleColumns(
        columnDefinitions,
        resolvedDefaultVisibleColumns,
      )
    ) {
      return 0;
    }
    const defaults = resolveDefaultVisibleColumns(
      columnDefinitions,
      resolvedDefaultVisibleColumns,
    );
    return countVisibleColumnLayoutDiff(state.visibleColumns, defaults);
  }, [
    columnViewGroups,
    columnDefinitions,
    resolvedDefaultVisibleColumns,
    state.visibleColumns,
  ]);

  const handleResetViewLayout = React.useCallback(() => {
    if (columnViewGroups.length > 0) {
      columnViewGroups.forEach((group) => {
        if (
          !canResolveDefaultVisibleColumns(
            group.columnDefinitions,
            group.defaultVisibleColumns,
          )
        ) {
          return;
        }
        group.onVisibleColumnsChange(
          ensureAtLeastOneVisibleColumn(
            resolveDefaultVisibleColumns(
              group.columnDefinitions,
              group.defaultVisibleColumns,
            ),
            group.columnDefinitions.map((column) => column.key),
          ),
        );
      });
      return;
    }
    if (
      !canResolveDefaultVisibleColumns(
        columnDefinitions,
        resolvedDefaultVisibleColumns,
      )
    ) {
      return;
    }
    handleVisibleColumnsChange(
      resolveDefaultVisibleColumns(
        columnDefinitions,
        resolvedDefaultVisibleColumns,
      ),
    );
  }, [
    columnViewGroups,
    columnDefinitions,
    resolvedDefaultVisibleColumns,
    handleVisibleColumnsChange,
  ]);

  const searchFromControl = searchFromEnabled ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(
            "h-7 shrink-0 rounded-full text-xs",
            compact ? "size-7 px-0" : "px-2",
            controlClassName,
          )}
          aria-label={`Search from ${searchFromSummary}`}
        >
          <Search
            className={cn("h-3.5 w-3.5 opacity-70", !compact && "sm:mr-1")}
          />
          <span
            className={cn(
              "max-w-[9rem] truncate",
              compact ? "sr-only" : "hidden sm:inline",
            )}
          >
            {searchFromSummary}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[220px]">
        <DropdownMenuLabel>Search from</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {searchFromViewGroupsResolved
          .flatMap((group) => group.options)
          .map((option) => (
            <DropdownMenuCheckboxItem
              key={option.value}
              checked={activeSearchFromValues.includes(option.value)}
              onCheckedChange={() => toggleSearchFromValue(option.value)}
              onSelect={(event) => event.preventDefault()}
            >
              {option.label}
            </DropdownMenuCheckboxItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;
  const defaultSearchLeadingAccessory = (
    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
      <Search className="h-3.5 w-3.5" />
    </span>
  );
  const searchLeadingContent =
    searchLeadingAccessory ??
    searchFromControl ??
    defaultSearchLeadingAccessory;

  const currentSettings: DisplaySettings = {
    ...(view?.value ? { layout: view.value } : {}),
    filters: filterStateAdapter?.write(state.filters) ?? state.filters,
    sortBy: state.sortBy,
    sortDirection: state.sortDirection,
    groupBy: state.groupBy,
    visibleColumns: state.visibleColumns,
    ...(columnViewGroups.length
      ? {
          columnGroups: Object.fromEntries(
            columnViewGroups.map((group) => [
              group.heading,
              group.visibleColumns,
            ]),
          ),
        }
      : {}),
    ...(conditionFilters ? { conditions: conditionFilters.value } : {}),
  };
  const defaultsRef = React.useRef<DisplaySettings>({
    ...currentSettings,
    filters: {},
    ...(props.defaultViewSettings ?? state.defaultViewSettings),
    visibleColumns:
      resolvedDefaultVisibleColumns ?? props.defaultViewSettings?.visibleColumns ?? state.defaultViewSettings?.visibleColumns ?? currentSettings.visibleColumns,
    ...(conditionFilters ? { conditions: [] } : {}),
  });
  const matchingView = useMatchingView(
    quickFilters,
    currentSettings,
    defaultsRef.current,
    props.dateFilterTimezone,
    props.displayedViewLayout,
    props.keepViewLayout,
  );
  const applySavedView = (saved: SavedView) => {
    if (props.onSavedViewApply) return props.onSavedViewApply(saved);
    const savedSettings = getViewSettings(saved.config);
    const layout = props.keepViewLayout
      ? props.displayedViewLayout
      : savedSettings ? savedSettings.layout ?? props.view?.value : defaultsRef.current.layout;
    const timezone = (layout && props.dateFilterTimezonesByLayout?.[layout]) || props.dateFilterTimezone;
    const resolved = readViewSettings(saved.config, defaultsRef.current, undefined, timezone);
    const settings = props.keepViewLayout && layout ? { ...resolved, layout } : resolved;
    props.onSavedViewSelect?.(saved, settings);
    onQuickFilterApply({ ...saved, config: encodeViewConfig(settings) });
    conditionFilters?.onChange(settings.conditions ?? []);
    for (const group of columnViewGroups) {
      const columns = settings.columnGroups?.[group.heading];
      if (columns) group.onVisibleColumnsChange(columns);
    }
    view?.onPresetApply?.(settings);
  };
  const displayChoiceOptions = displayChoiceDefinition?.options ?? [];
  const hiddenDisplayChoices = displayChoiceKey && displayChoiceOperatorKey
    ? displayChoiceOptions
        .filter(({ value }) => !choiceFilterMatches(
          state.filters[displayChoiceKey] ?? [],
          value,
          state.filters[displayChoiceOperatorKey]?.[0],
        ))
        .map(({ value }) => value)
    : [];
  const displayChoiceLabel = displayChoiceFilter?.label;
  const displayContent = (
    <>
      {view ? (
        <div className="flex gap-2 px-4 py-3" aria-label="View layout">
          {view.options.map((option) => (
            <Button
              key={option.value}
              type="button"
              variant="field"
              className={cn(
                "h-8 flex-1 rounded-full",
                toolbarControlStyles,
                view.value === option.value
                  ? toolbarControlSelectedStyles
                  : toolbarControlUnselectedStyles,
              )}
              aria-pressed={view.value === option.value}
              onClick={() => view.onChange(option.value)}
            >
              {option.value === "board" || option.value === "grid" ? (
                <LayoutGrid className="mr-2 h-4 w-4" />
              ) : (
                <List className="mr-2 h-4 w-4" />
              )}
              {option.label}
            </Button>
          ))}
        </div>
      ) : null}
      {groupByOptions.length || sortOptions.length || viewContent ? (
        <div className="px-4 py-3">
          {groupByOptions.length ? (
            <ToolbarSelectRow
              label="Group by"
              summary={
                groupByOptions.find((option) => option.key === state.groupBy)
                  ?.label ?? "No grouping"
              }
              persistenceKey={`${filterPersistenceKey}:group`}
            >
              <SearchableSelectInline
                items={groupByOptions}
                value={
                  groupByOptions.find(
                    (option) => option.key === state.groupBy,
                  ) ?? null
                }
                onValueChange={(option) => onGroupByChange(option?.key ?? null)}
                getItemId={(option) => option.key}
                getItemLabel={(option) => option.label}
                searchPlaceholder="Search groups..."
                allowClear={!groupByRequired}
                clearLabel="No grouping"
              />
            </ToolbarSelectRow>
          ) : null}
          {sortOptions.length ? (
            <>
              <ToolbarSelectRow
                label="Sort"
                summary={
                  sortOptions.find((option) => option.key === state.sortBy)
                    ?.label ?? "None"
                }
                persistenceKey={`${filterPersistenceKey}:sort`}
                accessory={
                  state.sortBy ? (
                    <button
                      type="button"
                      title={
                        state.sortDirection === "asc"
                          ? "Sort descending"
                          : "Sort ascending"
                      }
                      aria-label={
                        state.sortDirection === "asc"
                          ? "Sort descending"
                          : "Sort ascending"
                      }
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() =>
                        onSortChange(
                          state.sortBy,
                          state.sortDirection === "asc" ? "desc" : "asc",
                        )
                      }
                    >
                      {state.sortDirection === "asc" ? (
                        <ArrowUp className="h-4 w-4" />
                      ) : (
                        <ArrowDown className="h-4 w-4" />
                      )}
                    </button>
                  ) : null
                }
              >
                <SearchableSelectInline
                  items={sortOptions}
                  value={
                    sortOptions.find((option) => option.key === state.sortBy) ??
                    null
                  }
                  onValueChange={(option) =>
                    onSortChange(
                      option?.key ?? null,
                      option
                        ? option.key === state.sortBy
                          ? state.sortDirection
                          : "asc"
                        : "asc",
                    )
                  }
                  getItemId={(option) => option.key}
                  getItemLabel={(option) => option.label}
                  searchPlaceholder="Search sort options..."
                  allowClear
                  clearLabel="None"
                />
              </ToolbarSelectRow>
            </>
          ) : null}
          {typeof viewContent === "function"
            ? viewContent({ layout: view?.value, filters: state.filters, onChange: onFiltersChange })
            : viewContent}
        </div>
      ) : null}
      {filterDefinitions.length ||
      conditionFilters?.fields.length ||
      filterFooter ? (
        <div className="px-4 py-3">
          <p className="mb-2 text-sm text-muted-foreground">Filters</p>
          <ToolbarFilterPills
            {...filtersProps}
            hideClear
            trailingContent={
              <div className="inline-flex shrink-0 items-center gap-1">
                <ToolbarAddFilter {...filtersProps} openOnMount={filterRequested} onShortcutHandled={() => setFilterRequested(false)} />
                {effectiveActiveFilterCount ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 text-xs"
                    title="Remove all filters from this list"
                    onClick={handleClearAllFilters}
                  >
                    Clear all filters
                  </Button>
                ) : null}
              </div>
            }
            showDeletedActive={showDeletedActive}
            clearDeleted={onClearShowDeleted}
          />
          {filterFooter}
        </div>
      ) : null}
      {displayChoiceKey && displayChoiceOperatorKey && displayChoiceLabel && displayChoiceOptions.length ? (
        <div className="px-4 py-3" role="group" aria-label={displayChoiceLabel}>
          <p className="mb-2 text-sm text-muted-foreground">{displayChoiceLabel}</p>
          <div className="flex flex-wrap gap-1.5">
            {displayChoiceOptions.map((option) => {
              const isVisible = !hiddenDisplayChoices.includes(option.value);
              return (
                <button
                  key={String(option.value)}
                  type="button"
                  aria-pressed={isVisible}
                  className={cn(
                    displayPillClassName,
                    isVisible ? toolbarControlSelectedStyles : toolbarControlUnselectedStyles,
                  )}
                  onClick={() => {
                    const hidden = displayChoiceOptions
                      .map(({ value }) => value)
                      .filter((value) =>
                        value === option.value ? isVisible : hiddenDisplayChoices.includes(value),
                      );
                    const nextFilters = { ...state.filters };
                    if (hidden.length) {
                      nextFilters[displayChoiceKey] = hidden;
                      nextFilters[displayChoiceOperatorKey] = ["none"];
                    } else {
                      delete nextFilters[displayChoiceKey];
                      delete nextFilters[displayChoiceOperatorKey];
                    }
                    onFiltersChange(nextFilters);
                  }}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      {columnViewGroups.length || columnDefinitions.length ? (
        <div className="px-4 py-3">
          <p className="mb-2 text-sm text-muted-foreground">
            Display properties
          </p>
          {(columnViewGroups.length
            ? columnViewGroups
            : [
                {
                  heading: columnHeading,
                  columnDefinitions,
                  visibleColumns: state.visibleColumns,
                  onVisibleColumnsChange: handleVisibleColumnsChange,
                },
              ]
          ).map((group) => (
            <div key={group.heading} className="space-y-2 py-1">
              {columnViewGroups.length ? (
                <p className="text-xs text-muted-foreground">{group.heading}</p>
              ) : null}
              <div className="flex flex-wrap gap-1.5">
                {group.columnDefinitions.map((column) => {
                  const selected = group.visibleColumns.includes(column.key);
                  const required =
                    selected &&
                    group.visibleColumns.length === 1 &&
                    (columnViewGroups.length > 0 || !allowEmptyColumns);
                  return (
                    <button
                      key={column.key}
                      type="button"
                      aria-pressed={selected}
                      disabled={required}
                      className={cn(
                        displayPillClassName,
                        selected
                          ? toolbarControlSelectedStyles
                          : toolbarControlUnselectedStyles,
                      )}
                      onClick={() =>
                        group.onVisibleColumnsChange(
                          selected
                            ? group.visibleColumns.filter(
                                (key) => key !== column.key,
                              )
                            : [...group.visibleColumns, column.key],
                        )
                      }
                    >
                      {column.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {viewLayoutChangeCount ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-2 text-xs"
              title="Restore the default visible columns and layout"
              onClick={handleResetViewLayout}
            >
              Reset column layout to default
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
  const displayButton = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={cn(
        controlBtnClass(),
        "relative shrink-0 overflow-visible",
        toolbarControlStyles,
      )}
      aria-label="Display options"
      title={displayTooltip ? undefined : "Change filters, sorting and visible columns"}
    >
      <SlidersHorizontal className={iconClass()} />
      <span className={labelClass}>Display</span>
      {!matchingView ? (
        <span
          role="img"
          aria-label="Custom display settings"
          title="Custom display settings"
          className="absolute -right-1 -top-1 inline-flex h-2.5 w-2.5 rounded-full border border-background bg-primary"
        />
      ) : null}
    </Button>
  );
  if (displayInline) return <div className="min-w-0">{displayContent}</div>;

  return (
    <div
      ref={toolbarRef}
      data-shortcut-toolbar
      className={cn(
        "flex w-full flex-col gap-2",
        compact && "gap-1.5",
        className,
      )}
    >
      <div
        className={cn(
          "flex min-w-0 items-center gap-2",
          compact && "gap-1",
          rowClassName,
        )}
      >
        <div className="min-w-0 flex-1 overflow-x-auto py-1">
          {!hideViews ? (
            <ToolbarSavedViews
              hideShortcutHints={compact}
              committedViewHref={state.committedViewHref}
              activeViewId={props.activeViewId}
              dateFilterTimezone={props.dateFilterTimezone}
              displayedViewLayout={props.displayedViewLayout}
              keepViewLayout={props.keepViewLayout}
              reapplySelectedView={props.reapplySelectedView}
              views={quickFilters}
              target={viewTarget ?? quickFilters[0]?.target_entity}
              seedScope={props.seedScope}
              includeSavedView={props.includeSavedView}
              autoApplyDefaultView={props.autoApplyDefaultView}
              countViewMatches={props.countViewMatches}
              current={currentSettings}
              defaults={defaultsRef.current}
              onApply={applySavedView}
              renderEditor={(draft, onChange) => (
                <DataTableToolbar
                  {...props}
                  displayInline
                  hideViews
                  editingSavedView
                  hideSearch
                  filterFooter={undefined}
                  viewContent={
                    typeof viewContent === "function" ? viewContent : undefined
                  }
                  showDeletedActive={false}
                  onClearShowDeleted={undefined}
                  state={{
                    ...state,
                    ...draft,
                    filters:
                      filterStateAdapter?.read(draft.filters) ?? draft.filters,
                  }}
                  onSearchChange={() => {}}
                  onFiltersChange={(filters) =>
                    onChange({
                      ...draft,
                      filters: filterStateAdapter?.write(filters) ?? filters,
                    })
                  }
                  onSortChange={(sortBy, sortDirection) =>
                    onChange({ ...draft, sortBy, sortDirection })
                  }
                  onGroupByChange={(groupBy) => onChange({ ...draft, groupBy })}
                  onVisibleColumnsChange={(visibleColumns) =>
                    onChange({ ...draft, visibleColumns })
                  }
                  onQuickFilterApply={() => {}}
                  onReset={() => {}}
                  view={
                    view
                      ? {
                          ...view,
                          value: draft.layout ?? view.value,
                          onChange: (layout) => {
                            const groups = props.groupByOptionsForLayout?.(layout);
                            const requiresGroup = props.groupByRequiredForLayout?.(layout);
                            const groupBy = !groups || groups.some(({ key }) => key === draft.groupBy)
                              ? draft.groupBy
                              : requiresGroup ? groups[0]?.key ?? null : null;
                            onChange({ ...draft, layout, groupBy });
                          },
                          onPresetApply: undefined,
                        }
                      : undefined
                  }
                  conditionFilters={
                    conditionFilters
                      ? {
                          ...conditionFilters,
                          value: draft.conditions ?? [],
                          onChange: (conditions) =>
                            onChange({ ...draft, conditions }),
                        }
                      : undefined
                  }
                  columnViewGroups={columnViewGroups.map((group) => ({
                    ...group,
                    visibleColumns:
                      draft.columnGroups?.[group.heading] ??
                      group.visibleColumns,
                    onVisibleColumnsChange: (columns) =>
                      onChange({
                        ...draft,
                        columnGroups: {
                          ...draft.columnGroups,
                          [group.heading]: columns,
                        },
                      }),
                  }))}
                />
              )}
            />
          ) : null}
        </div>
        {/* Search */}
        {!hideSearch ? (
          !searchOpen && searchValue ? (
            <div className={cn("flex h-10 min-w-0 max-w-sm items-center rounded-md border border-input px-2", searchContainerClassName)}>
              {searchLeadingContent}
              <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
              <Input aria-label="Search records" placeholder={searchPlaceholder} value={searchValue}
                onChange={event => setSearchValue(event.target.value)}
                className={cn("h-full min-w-0 flex-1 border-0 bg-transparent px-2 shadow-none focus-visible:ring-0", searchInputClassName)} />
              <button type="button" aria-label="Clear search" onClick={() => setSearchValue('')}><X className="h-4 w-4" /></button>
              {searchAccessory}
            </div>
          ) : <Popover open={searchOpen} onOpenChange={setSearchOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Search"
                title="Search the list"
                className={cn(
                  compact ? "size-9" : "size-10",
                  "shrink-0",
                  toolbarControlStyles,
                  searchValue && toolbarControlSelectedStyles,
                )}
              >
                <Search className="h-4 w-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              aria-label="Search records"
              className="w-[min(420px,calc(100vw-24px))] p-2"
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                searchInputRef.current?.focus();
              }}
            >
              <div
                className={cn(
                  "flex h-10 min-w-0 items-center rounded-md border border-input px-2 focus-within:ring-2 focus-within:ring-ring",
                  searchContainerClassName,
                )}
              >
                {searchLeadingContent}
                <Input
                  ref={searchInputRef}
                  aria-label="Search records"
                  placeholder={searchPlaceholder}
                  value={searchValue}
                  onChange={(event) => setSearchValue(event.target.value)}
                  className={cn(
                    "h-full min-w-0 flex-1 border-0 bg-transparent px-2 shadow-none focus-visible:ring-0",
                    searchInputClassName,
                  )}
                />
                {searchValue ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    title="Clear the search text"
                    onClick={() => setSearchValue("")}
                    className="shrink-0 text-muted-foreground hover:text-foreground"
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
              {searchAccessory}
            </PopoverContent>
          </Popover>
        ) : null}

        <Popover open={filterOpen} onOpenChange={setFilterOpen}>
          {displayTooltip ? (
            <TooltipProvider delayDuration={0}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>{displayButton}</PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent>{displayTooltip}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : (
            <PopoverTrigger asChild>{displayButton}</PopoverTrigger>
          )}
          <PopoverContent
            align="end"
            collisionPadding={8}
            aria-label="Display options"
            className="max-h-[min(80dvh,700px,var(--radix-popover-content-available-height))] w-[min(420px,calc(100vw-24px))] overflow-y-auto overscroll-contain p-0"
          >
            {displayContent}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
