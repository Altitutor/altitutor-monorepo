"use client";

import * as React from "react";
import { KeyboardShortcut } from "./keyboard-shortcut";
import { CollectionPickerContext } from "./collection-picker-context";
import { useKeyboardNavigation } from "./keyboard-navigation";
import { Check, ChevronDown, Loader2 } from "lucide-react";

import { cn } from "../lib/cn";
import { Button } from "./button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "./command";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { isInsideModal } from "../lib/modal-interact-outside";

export interface SearchableSelectGroup<T> {
  label: string;
  items: T[];
}

/** Stable cmdk value for the clear/"None" option. */
export const SEARCHABLE_SELECT_CLEAR_VALUE = "__clear__";

/** Whether the clear option should appear for the current search query. */
export function clearOptionMatchesSearch(clearLabel: string, search: string): boolean {
  const query = search.trim().toLowerCase();
  if (!query) return true;
  return clearLabel.toLowerCase().includes(query);
}

interface SearchableSelectCommonProps<T> {
  /** Items to display in the list (ignored when groups is provided) */
  items: T[];
  /** Grouped items - when provided, renders multiple CommandGroups with headings */
  groups?: SearchableSelectGroup<T>[];
  /** Currently selected item (null for none) */
  value: T | null;
  /** Get display label for an item */
  getItemLabel: (item: T) => string;
  /** Get unique id for an item (for comparison) */
  getItemId: (item: T) => string;
  /** Get search/filter value for an item. Defaults to getItemLabel */
  getItemValue?: (item: T) => string;
  /** Placeholder when no item selected */
  placeholder?: string;
  /** Placeholder for the search input */
  searchPlaceholder?: string;
  /** Message when no items match */
  emptyMessage?: string;
  /** Custom trigger element */
  trigger?: React.ReactNode;
  /** Whether the select is disabled */
  disabled?: boolean;
  /** Show loading state */
  loading?: boolean;
  /** Show "None" / clear option for nullable selection */
  allowClear?: boolean;
  /** Label for the clear option when allowClear is true (default: "None") */
  clearLabel?: string;
  /** Optional footer (e.g. "Add to X" button) */
  footer?: React.ReactNode;
  /** Popover alignment */
  align?: "start" | "center" | "end";
  /** Popover side */
  side?: "top" | "bottom" | "left" | "right";
  /** Popover content width */
  contentWidth?: string;
  /** Keep the menu inside a fullscreen or otherwise isolated surface. */
  popoverContainer?: HTMLElement | null;
  /** For server-side search: parent controls items, we pass search to parent */
  onSearchChange?: (query: string) => void;
  /** Custom render for each item */
  renderItem?: (item: T, isSelected: boolean) => React.ReactNode;
  /** Whether an item is disabled (non-selectable) */
  getItemDisabled?: (item: T) => boolean;
  /** Additional class names */
  className?: string;
  triggerClassName?: string;
  /** Make the trigger wrapper fill its parent container. Form fields should pass true. Compact toolbar/button triggers can omit it. */
  fullWidth?: boolean;
  /** Accessible name for the default combobox trigger. */
  ariaLabel?: string;
  /** Controlled open state - when provided, parent controls when popover is open */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Show chevron on the right side of the trigger button (default: true) */
  showChevron?: boolean;
  /** Button variant for the default trigger (default: field) */
  triggerVariant?: 'outline' | 'field';
  /** Keep focus on the drag source when opening as a drop target. */
  autoFocus?: boolean;
  popoverLabel?: string;
  getItemDragProps?: (item: T) => Pick<React.ComponentProps<typeof CommandItem>, "className" | "onDragOver" | "onDragLeave" | "onDrop">;
  /** Render the portaled menu with the light UCAT editor palette. */
  forceLight?: boolean;
}

export type SearchableSelectProps<T> = SearchableSelectCommonProps<T> & (
  | { awaitSelection?: false; onValueChange: (value: T | null) => void }
  /** Disable selection while saving and close only on success. */
  | { awaitSelection: true; onValueChange: (value: T | null) => Promise<boolean> }
);

/**
 * A searchable dropdown/combobox using the Command (cmdk) pattern.
 * Matches the UI of the tutor-web "Add to sets" dropdown.
 *
 * Supports both client-side filtering (default) and server-side search
 * via onSearchChange. When onSearchChange is provided, filtering is
 * disabled and the parent controls the items list.
 */
export function SearchableSelect<T>({
  items,
  groups,
  value,
  onValueChange,
  awaitSelection = false,
  getItemLabel,
  getItemId,
  getItemValue,
  placeholder = "Select...",
  searchPlaceholder = "Search...",
  emptyMessage = "No results found.",
  trigger,
  disabled = false,
  loading = false,
  allowClear = false,
  clearLabel = "None",
  footer,
  align = "start",
  side = "bottom",
  contentWidth,
  popoverContainer,
  onSearchChange,
  renderItem,
  getItemDisabled,
  className,
  triggerClassName,
  fullWidth = false,
  ariaLabel,
  open: controlledOpen,
  onOpenChange,
  showChevron = true,
  triggerVariant = 'field',
  forceLight = false,
  autoFocus = true,
  popoverLabel,
  getItemDragProps,
}: SearchableSelectProps<T>) {
  const collectionPicker = React.useContext(CollectionPickerContext);
  const keyboardEnabled = useKeyboardNavigation();
  const commandRef = React.useRef<HTMLDivElement>(null);
  const [selecting, setSelecting] = React.useState(false);
  const [internalOpen, setInternalOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [highlightedValue, setHighlightedValue] = React.useState<string | undefined>(undefined);
  const triggerRef = React.useRef<HTMLSpanElement>(null);
  const [enableModalScroll, setEnableModalScroll] = React.useState(false);

  const open = controlledOpen ?? internalOpen;

  /** Avoid infinite loops when parents pass inline `onSearchChange` handlers. */
  const onSearchChangeRef = React.useRef(onSearchChange);
  React.useLayoutEffect(() => {
    onSearchChangeRef.current = onSearchChange;
  });

  React.useLayoutEffect(() => {
    if (!open) {
      setEnableModalScroll(false);
      return;
    }
    setEnableModalScroll(isInsideModal(triggerRef.current));
  }, [open]);

  const setOpen = React.useCallback(
    (next: boolean) => {
      if (disabled && next) return;
      if (controlledOpen === undefined) {
        setInternalOpen(next);
      }
      onOpenChange?.(next);
    },
    [disabled, onOpenChange, controlledOpen]
  );

  const isServerSideSearch = Boolean(onSearchChange);
  const getValue = getItemValue ?? getItemLabel;
  // Server-side search disables cmdk filtering, so gate "None" ourselves.
  // Client-side relies on keywords={[clearLabel]} for the same behavior.
  const showClearOption =
    allowClear && (!isServerSideSearch || clearOptionMatchesSearch(clearLabel, search));

  // When using server-side search, auto-highlight first item when results change
  const firstSelectableValue = React.useMemo(() => {
    if (!isServerSideSearch || loading) return undefined;
    if (showClearOption) return SEARCHABLE_SELECT_CLEAR_VALUE;
    if (groups && groups.length > 0) {
      const firstGroup = groups.find((g) => g.items.length > 0);
      const firstItem = firstGroup?.items[0];
      if (firstItem) {
        const disabled = getItemDisabled?.(firstItem) ?? false;
        if (!disabled) return `${getItemId(firstItem)}-${getValue(firstItem)}`;
        const firstEnabled = firstGroup.items.find((i) => !(getItemDisabled?.(i) ?? false));
        return firstEnabled ? `${getItemId(firstEnabled)}-${getValue(firstEnabled)}` : undefined;
      }
      return undefined;
    }
    const firstItem = items[0];
    if (!firstItem) return undefined;
    const disabled = getItemDisabled?.(firstItem) ?? false;
    if (!disabled) return `${getItemId(firstItem)}-${getValue(firstItem)}`;
    const firstEnabled = items.find((i) => !(getItemDisabled?.(i) ?? false));
    return firstEnabled ? `${getItemId(firstEnabled)}-${getValue(firstEnabled)}` : undefined;
  }, [
    isServerSideSearch,
    loading,
    showClearOption,
    groups,
    items,
    getItemId,
    getValue,
    getItemDisabled,
  ]);

  React.useEffect(() => {
    if (isServerSideSearch && firstSelectableValue !== undefined) {
      setHighlightedValue(firstSelectableValue);
    } else if (!loading) {
      setHighlightedValue(undefined);
    }
  }, [isServerSideSearch, firstSelectableValue, loading]);

  const handleSearchChange = React.useCallback((query: string) => {
    setSearch(query);
    onSearchChangeRef.current?.(query);
  }, []);

  const handleSelect = React.useCallback(async (item: T | null) => {
    if (selecting || collectionPicker?.busy || (item && getItemDisabled?.(item))) return;
    if (collectionPicker?.select || awaitSelection) {
      setSelecting(true);
      try {
        const saved = collectionPicker?.select
          ? await collectionPicker.select(item ? getItemId(item) : null)
          : await onValueChange(item);
        if (!saved) return;
      } finally {
        setSelecting(false);
      }
    } else onValueChange(item);
    setOpen(false); setSearch(""); onSearchChangeRef.current?.("");
  }, [awaitSelection, onValueChange, setOpen, collectionPicker, getItemId, getItemDisabled, selecting]);
  const shortcutField = collectionPicker?.field ?? triggerRef.current?.closest('[data-shortcut-field]')?.getAttribute('data-shortcut-field');
  const numericShortcuts = keyboardEnabled && Boolean(shortcutField) && !selecting && !collectionPicker?.busy;
  const flatItems = groups?.flatMap(group => group.items) ?? items;
  const shortcutFor = (item: T) => {
    if (!numericShortcuts || getItemDisabled?.(item)) return undefined;
    const id = getItemId(item);
    if ((shortcutField === 'priority' || shortcutField === 'p') && /^[0-9]$/.test(id)) return id;
    const index = flatItems.findIndex(candidate => getItemId(candidate) === id);
    return index >= 0 && index < 9 ? String(index + 1) : undefined;
  };
  const numberHint = (item: T) => { const key = shortcutFor(item); return key ? <KeyboardShortcut keys={[key]} className="ml-auto" /> : null; };

  React.useEffect(() => {
    if (!open) {
      setSearch("");
      onSearchChangeRef.current?.("");
    } else if (isServerSideSearch) {
      onSearchChangeRef.current?.("");
    }
  }, [open, isServerSideSearch]);

  const displayValue = value ? getItemLabel(value) : placeholder;

  const defaultTrigger = (
    <Button
      variant={triggerVariant}
      role="combobox"
      aria-label={ariaLabel}
      aria-expanded={open}
      aria-haspopup="listbox"
      disabled={disabled}
      className={cn("w-full justify-between font-normal", triggerClassName)}
    >
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-left",
          !value && "text-muted-foreground",
        )}
      >
        {displayValue}
      </span>
      {showChevron && (
        <ChevronDown className="ml-2 h-4 w-4 shrink-0 text-muted-foreground opacity-50" aria-hidden />
      )}
    </Button>
  );

  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <span
        ref={triggerRef}
        data-searchable-select-trigger=""
        className={cn("flex max-w-full", fullWidth ? "w-full min-w-0" : "w-fit")}
      >
        <PopoverTrigger asChild>
          {collectionPicker?.triggerLabel && React.isValidElement<{ 'aria-label'?: string }>(trigger ?? defaultTrigger)
            ? React.cloneElement((trigger ?? defaultTrigger) as React.ReactElement<{ 'aria-label'?: string }>, { 'aria-label': collectionPicker.triggerLabel })
            : trigger ?? defaultTrigger}
        </PopoverTrigger>
      </span>
      <PopoverContent
        container={popoverContainer ?? collectionPicker?.container?.()}
        enableModalScroll={enableModalScroll}
        className={cn(
          !contentWidth && "w-[280px]",
          "p-0 z-[100] overflow-hidden max-h-[min(400px,80vh)] flex flex-col",
          className
        )}
        align={align}
        side={side}
        aria-label={popoverLabel}
        onOpenAutoFocus={(event) => { if (!autoFocus) event.preventDefault(); }}
        onCloseAutoFocus={(event) => { if (!autoFocus) event.preventDefault(); }}
        style={{
          ...(contentWidth ? { width: contentWidth } : {}),
          ...(forceLight ? { backgroundColor: '#ffffff', color: '#000000' } : {}),
        }}
      >
        <Command
          ref={commandRef}
          onKeyDownCapture={(event) => {
            if (!numericShortcuts || event.repeat || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !/^[0-9]$/.test(event.key)) return;
            const node = [...(commandRef.current?.querySelectorAll<HTMLElement>('[data-picker-shortcut]') ?? [])].find(node => node.dataset.pickerShortcut === event.key && !node.closest('[hidden]') && node.getAttribute('aria-disabled') !== 'true');
            if (!node) return;
            const item = flatItems.find(item => shortcutFor(item) === event.key);
            if (!item && !(allowClear && event.key === '0')) return;
            event.preventDefault(); event.stopPropagation(); void handleSelect(item ?? null);
          }}
          shouldFilter={!isServerSideSearch}
          disablePointerSelection={false}
          value={isServerSideSearch ? highlightedValue ?? "" : undefined}
          onValueChange={isServerSideSearch ? setHighlightedValue : undefined}
          style={forceLight ? { backgroundColor: '#ffffff', color: '#000000' } : undefined}
          className="rounded-lg border-0 flex flex-col min-h-0 flex-1 overflow-hidden"
        >
          <CommandInput
            placeholder={searchPlaceholder}
            value={isServerSideSearch ? search : undefined}
            onValueChange={isServerSideSearch ? handleSearchChange : undefined}
          />
          <CommandList className="max-h-[min(300px,50vh)] overflow-y-auto overscroll-contain">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Searching...</span>
              </div>
            ) : (
              <>
                <CommandEmpty>{emptyMessage}</CommandEmpty>
                {groups ? (
                  <>
                    {showClearOption && (
                      <CommandGroup>
                        <CommandItem
                          value={SEARCHABLE_SELECT_CLEAR_VALUE}
                          data-picker-shortcut={numericShortcuts ? "0" : undefined}
                          keywords={[clearLabel]}
                          onSelect={() => handleSelect(null)}
                          className="flex items-center gap-2"
                        >
                          <Check className={cn("h-4 w-4 flex-shrink-0", value ? "opacity-0" : "opacity-100")} />
                          <span className={!value ? "font-medium" : ""}>{clearLabel}</span>
                        </CommandItem>
                      </CommandGroup>
                    )}
                    {groups.map((group) => (
                    <CommandGroup key={group.label} heading={group.label}>
                      {group.items.map((item) => {
                        const id = getItemId(item);
                        const isSelected = value ? getItemId(value) === id : false;
                        const itemValue = `${id}-${getValue(item)}`;
                        const isDisabled = getItemDisabled?.(item) ?? false;
                        const dragProps = getItemDragProps?.(item);

                        return (
                          <CommandItem
                            key={id}
                            value={itemValue}
                            {...dragProps}
                            disabled={isDisabled || selecting || collectionPicker?.busy}
                            data-picker-shortcut={shortcutFor(item)}
                            onSelect={() => !isDisabled && handleSelect(item)}
                            className={cn("flex items-center gap-2", dragProps?.className)}
                          >
                            {renderItem ? (
                              renderItem(item, isSelected)
                            ) : (
                              <>
                                <Check
                                  className={cn(
                                    "h-4 w-4 flex-shrink-0",
                                    isSelected ? "opacity-100" : "opacity-0"
                                  )}
                                />
                                <span className={isSelected ? "font-medium" : ""}>
                                  {getItemLabel(item)}
                                </span>
                              </>
                            )}
                            {numberHint(item)}
                          </CommandItem>
                        );
                      })}
                    </CommandGroup>
                  ))}
                  </>
                ) : (
                  <CommandGroup>
                    {showClearOption && (
                      <CommandItem
                        value={SEARCHABLE_SELECT_CLEAR_VALUE}
                          data-picker-shortcut={numericShortcuts ? "0" : undefined}
                        keywords={[clearLabel]}
                        onSelect={() => handleSelect(null)}
                        className="flex items-center gap-2"
                      >
                        <Check className={cn("h-4 w-4 flex-shrink-0", value ? "opacity-0" : "opacity-100")} />
                        <span className={!value ? "font-medium" : ""}>{clearLabel}</span>
                      </CommandItem>
                    )}
                    {items.map((item) => {
                      const id = getItemId(item);
                      const isSelected = value ? getItemId(value) === id : false;
                      const itemValue = `${id}-${getValue(item)}`;
                      const isDisabled = getItemDisabled?.(item) ?? false;
                      const dragProps = getItemDragProps?.(item);

                      return (
                        <CommandItem
                          key={id}
                          value={itemValue}
                          {...dragProps}
                          disabled={isDisabled || selecting || collectionPicker?.busy}
                          data-picker-shortcut={shortcutFor(item)}
                          onSelect={() => !isDisabled && handleSelect(item)}
                          className={cn("flex items-center gap-2", dragProps?.className)}
                        >
                          {renderItem ? (
                            renderItem(item, isSelected)
                          ) : (
                            <>
                              <Check
                                className={cn(
                                  "h-4 w-4 flex-shrink-0",
                                  isSelected ? "opacity-100" : "opacity-0"
                                )}
                              />
                              <span className={isSelected ? "font-medium" : ""}>
                                {getItemLabel(item)}
                              </span>
                            </>
                          )}
                          {numberHint(item)}
                        </CommandItem>
                      );
                    })}
                  </CommandGroup>
                )}
              </>
            )}
          </CommandList>
          {collectionPicker?.error && <p role="alert" className="px-3 py-2 text-sm text-destructive">{collectionPicker.error}</p>}
        </Command>
        {footer && <div className="border-t p-2">{footer}</div>}
      </PopoverContent>
    </Popover>
  );
}
