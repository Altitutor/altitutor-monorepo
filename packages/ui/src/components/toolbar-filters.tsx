"use client";

import * as React from "react";
import { DATE_FILTER_OPERATORS, dateFilterBounds, resolveQuickFilterPlaceholders } from "@altitutor/shared";
import { SmartDatePickerPopover } from "./smart-date-picker";
import type {
  DataTableFilterDefinition,
  DataTableFilterOption,
} from "@altitutor/shared";
import { Command, CommandInput, CommandList, CommandGroup, CommandItem } from "./command";
import { Plus, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useRemountPersistentState } from "../hooks/use-remount-persistent-state";
import { useMediaQuery } from "../hooks/use-media-query";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "./dropdown-menu";
import { SearchableSelectInline } from "./searchable-select-inline";
import { DateRangeFilter } from "./date-range-filter";
import { Input } from "./input";
import { Checkbox } from "./checkbox";
import { Button } from "./button";
import {
  FilterPill,
  filterSegmentClass,
  InlineFilterText,
  TEXT_FILTER_OPERATORS,
  CHOICE_FILTER_OPERATORS,
  type ToolbarConditionFilters,
  type ToolbarFilterCondition,
  type ToolbarFilterOperator,
} from "./toolbar-filter-pill";

export type ToolbarFilterEditorContext = {
  layout?: string;
  filters: Record<string, unknown[]>;
  onChange: (filters: Record<string, unknown[]>) => void;
};
export type ToolbarFilterEditor =
  | React.ReactNode
  | ((context: ToolbarFilterEditorContext) => React.ReactNode);

export type ToolbarFilterChangeOptions = {
  manualDateKeys?: string[];
};

export interface ToolbarFiltersProps {
  openOnMount?: boolean;
  onShortcutHandled?: () => void;
  definitions: DataTableFilterDefinition[];
  filters: Record<string, unknown[]>;
  onChange: (filters: Record<string, unknown[]>, options?: ToolbarFilterChangeOptions) => void;
  conditions?: ToolbarConditionFilters;
  customContent?: Record<string, ToolbarFilterEditor>;
  onSearchChange?: (key: string, value: string) => void;
  persistenceKey: string;
  clearVersion?: number;
  editingSavedView?: boolean;
  dateFilterTimezone?: string;
}

const relativeDateOptions = [
  { token: "$TODAY$", label: "Today" },
  { token: "$YESTERDAY$", label: "Yesterday" },
  { token: "$TOMORROW$", label: "Tomorrow" },
  { token: "$THIS_WEEK$", label: "This week" },
  { token: "$MONDAY_THIS_WEEK$", label: "Start of this week" },
  { token: "$SUNDAY_THIS_WEEK$", label: "End of this week" },
];

function relativeDateLabel(token: unknown) {
  const preset = relativeDateOptions.find((option) => option.token === token)?.label;
  if (preset || typeof token !== "string") return preset;
  const match = /^\$TODAY([+-])(\d{1,4})\$$/.exec(token);
  if (!match) return undefined;
  const count = Number(match[2]);
  return `${count} ${count === 1 ? "day" : "days"} ${match[1] === "-" ? "before" : "after"} today`;
}

function getRelativeDateToken(value: unknown) {
  return value && typeof value === "object" && "token" in value && typeof value.token === "string"
    ? value.token
    : undefined;
}

function RelativeDateEditor({ onChange, selected }: { onChange: (token: string) => void; selected?: unknown }) {
  const [days, setDays] = React.useState("");
  const count = Number(days);
  const valid = Number.isInteger(count) && count > 0 && count <= 3650;
  return (
    <div className="space-y-2 p-3" role="group" aria-label="Relative dates">
      <div className="flex flex-wrap gap-1">
        {relativeDateOptions.map(({ token, label }) => (
          <Button key={token} type="button" size="sm" variant="outline"
            aria-pressed={selected === token} className="h-7 rounded-full text-xs aria-pressed:bg-muted"
            onClick={() => onChange(token)}>{label}</Button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Input aria-label="Number of days" className="h-7 w-24" type="number" min={1} max={3650} step={1}
          value={days} onChange={(event) => setDays(event.target.value)}
          onKeyDown={(event) => { if (event.key !== "Escape") event.stopPropagation(); }} />
        <Button type="button" size="sm" variant="outline" className="h-7 text-xs"
          disabled={!valid} onClick={() => onChange(`$TODAY-${count}$`)}>Before today</Button>
        <Button type="button" size="sm" variant="outline" className="h-7 text-xs"
          disabled={!valid} onClick={() => onChange(`$TODAY+${count}$`)}>After today</Button>
      </div>
    </div>
  );
}

function definitionKeys(definition: DataTableFilterDefinition) {
  return [
    definition.key,
    `${definition.key}__operator`,
    `${definition.key}__anchor`,
    `${definition.key}__relative`,
    definition.minKey,
    definition.maxKey,
    definition.fromKey,
    definition.toKey,
  ].filter((key): key is string => Boolean(key));
}

function filterSummary(
  definition: DataTableFilterDefinition,
  filters: Record<string, unknown[]>,
) {
  const values = filters[definition.key] ?? [];
  if (definition.type === "number-range" || definition.type === "date-range") {
    if (values.includes("__null__"))
      return definition.nullOptionLabel ?? "Empty";
    const from = filters[definition.minKey ?? definition.fromKey ?? ""]?.[0];
    const to = filters[definition.maxKey ?? definition.toKey ?? ""]?.[0];
    if ((from == null || from === "") && (to == null || to === "")) return "";
    return [
      from == null || from === "" ? "Any" : String(from),
      to == null || to === "" ? "Any" : String(to),
    ].join(" – ");
  }
  return values
    .map(
      (value) =>
        definition.options?.find(
          (option) => String(option.value) === String(value),
        )?.label ??
        (typeof value === "object" ? "Custom value" : String(value)),
    )
    .join(", ");
}

function FilterValueEditor({
  definition,
  ...props
}: ToolbarFiltersProps & { definition: DataTableFilterDefinition }) {
  const { filters, onChange, customContent, onSearchChange } = props;
  const custom = customContent?.[definition.key];
  if (custom != null)
    return (
      <>
        {typeof custom === "function" ? custom({ filters, onChange }) : custom}
      </>
    );
  const setValue = (key: string, value: unknown) => {
    const next = { ...filters };
    if (value == null || value === "") delete next[key];
    else next[key] = [value];
    onChange(next);
  };
  if (
    definition.type === "date-range" &&
    definition.fromKey &&
    definition.toKey
  ) {
    const relativeKey = `${definition.key}__relative`;
    const applyDates = (from: string | null, to: string | null) => {
      const next = { ...filters };
      delete next[`${definition.key}__operator`];
      delete next[`${definition.key}__anchor`];
      delete next[relativeKey];
      if (from) next[definition.fromKey!] = [from];
      else delete next[definition.fromKey!];
      if (to) next[definition.toKey!] = [to];
      else delete next[definition.toKey!];
      onChange(next, { manualDateKeys: [definition.fromKey!, definition.toKey!] });
    };
    return (
      <>
        {!props.editingSavedView && (
          <DateRangeFilter
            fromValue={String(filters[definition.fromKey]?.[0] ?? "")}
            toValue={String(filters[definition.toKey]?.[0] ?? "")}
            onFromChange={(value) => applyDates(value, String(filters[definition.toKey!]?.[0] ?? ""))}
            onToChange={(value) => applyDates(String(filters[definition.fromKey!]?.[0] ?? ""), value)}
            onRangeChange={applyDates}
          />
        )}
        <RelativeDateEditor
          selected={getRelativeDateToken(filters[relativeKey]?.[0])}
          onChange={(token) => {
            const next = { ...filters };
            const operator = String(filters[`${definition.key}__operator`]?.[0] ?? "between");
            delete next[`${definition.key}__anchor`];
            const bounds = dateFilterBounds(operator, "2000-01-01");
            if (!bounds.from) delete next[definition.fromKey!];
            if (!bounds.to) delete next[definition.toKey!];
            next[relativeKey] = [{ token, fromKey: definition.fromKey, toKey: definition.toKey, operator }];
            onChange(resolveQuickFilterPlaceholders(next, undefined, props.dateFilterTimezone));
          }}
        />
      </>
    );
  }
  if (
    definition.type === "number-range" &&
    definition.minKey &&
    definition.maxKey
  ) {
    return (
      <div className="space-y-3 p-3">
        {definition.nullOptionLabel ? (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={(filters[definition.key] ?? []).includes("__null__")}
              onCheckedChange={(checked) =>
                setValue(definition.key, checked ? "__null__" : null)
              }
            />
            {definition.nullOptionLabel}
          </label>
        ) : null}
        <div className="flex gap-2">
          {[
            { key: definition.minKey, label: "Min" },
            { key: definition.maxKey, label: "Max" },
          ].map(({ key, label }) => (
            <label key={key} className="min-w-0 flex-1 space-y-1 text-xs">
              {label}
              <Input
                type="number"
                aria-label={`${definition.label} ${label.toLowerCase()}`}
                value={String(filters[key]?.[0] ?? "")}
                onChange={(event) =>
                  setValue(
                    key,
                    event.target.value === ""
                      ? null
                      : Number.isFinite(Number(event.target.value))
                        ? Number(event.target.value)
                        : null,
                  )
                }
              />
            </label>
          ))}
        </div>
      </div>
    );
  }
  if (definition.type === "date")
    return (
      <Input
        type="date"
        aria-label={definition.label}
        value={String(filters[definition.key]?.[0] ?? "")}
        onChange={(event) => setValue(definition.key, event.target.value)}
      />
    );
  const options = definition.options ?? [];
  return (
    <SearchableSelectInline<DataTableFilterOption>
      items={options}
      value={options.filter((option) =>
        (filters[definition.key] ?? []).some(
          (value) => String(value) === String(option.value),
        ),
      )}
      onValueChange={(selected) => {
        const next = { ...filters };
        if (selected.length)
          next[definition.key] = selected.map((option) => option.value);
        else delete next[definition.key];
        onChange(next);
      }}
      getItemId={(option) => String(option.value)}
      getItemLabel={(option) => option.label}
      searchPlaceholder={
        definition.searchPlaceholder ??
        `Search ${definition.label.toLowerCase()}...`
      }
      multiSelect
      onSearchChange={
        definition.searchable && onSearchChange
          ? (query) => onSearchChange(definition.key, query)
          : undefined
      }
    />
  );
}

function DateFilterSegments({
  definition,
  filters,
  onChange,
}: ToolbarFiltersProps & { definition: DataTableFilterDefinition }) {
  const operator = String(
    filters[`${definition.key}__operator`]?.[0] ?? "between",
  );
  const fromKey = definition.fromKey!;
  const toKey = definition.toKey!;
  const from = String(filters[fromKey]?.[0] ?? "");
  const to = String(filters[toKey]?.[0] ?? "");
  const anchor = String(
    filters[`${definition.key}__anchor`]?.[0] ?? from ?? to,
  );
  const relativeLabel = relativeDateLabel(getRelativeDateToken(filters[`${definition.key}__relative`]?.[0]));
  const parts =
    operator === "between"
      ? [
          { key: fromKey, value: from, label: "start date" },
          { key: toKey, value: to, label: "end date" },
        ]
      : [{ key: fromKey, value: anchor || to, label: "date" }];
  return (
    <>
      {parts.map((part) => (
        <SmartDatePickerPopover
          key={part.label}
          value={part.value || null}
          onChange={(isoValue) => {
            const value = isoValue?.split("T")[0] ?? null;
            const next = { ...filters };
            delete next[`${definition.key}__relative`];
            if (operator === "between") {
              if (value) next[part.key] = [value];
              else delete next[part.key];
            } else {
              delete next[fromKey];
              delete next[toKey];
              const bounds = dateFilterBounds(operator, value ?? "");
              if (bounds.from) next[fromKey] = [bounds.from];
              if (bounds.to) next[toKey] = [bounds.to];
              if (value) next[`${definition.key}__anchor`] = [value];
              else delete next[`${definition.key}__anchor`];
            }
            onChange(next, { manualDateKeys: [fromKey, toKey] });
          }}
        >
          <button
            type="button"
            className={filterSegmentClass}
            aria-label={`Change ${part.label} for ${definition.label}`}
          >
            {relativeLabel && part.key === fromKey ? relativeLabel : part.value || "Select date…"}
          </button>
        </SmartDatePickerPopover>
      ))}
    </>
  );
}

function changeDateOperator(
  definition: DataTableFilterDefinition,
  filters: Record<string, unknown[]>,
  operator: string,
  timezone?: string,
) {
  const next = { ...filters };
  const anchor = String(
    filters[`${definition.key}__anchor`]?.[0] ??
      filters[definition.fromKey!]?.[0] ??
      filters[definition.toKey!]?.[0] ??
      "",
  );
  next[`${definition.key}__operator`] = [operator];
  const relativeKey = `${definition.key}__relative`;
  const token = getRelativeDateToken(filters[relativeKey]?.[0]);
  if (token) {
    const bounds = dateFilterBounds(operator, "2000-01-01");
    if (!bounds.from) delete next[definition.fromKey!];
    if (!bounds.to) delete next[definition.toKey!];
    next[relativeKey] = [{ token, fromKey: definition.fromKey, toKey: definition.toKey, operator }];
    return resolveQuickFilterPlaceholders(next, undefined, timezone);
  }
  if (operator === "between") {
    delete next[`${definition.key}__anchor`];
    if (anchor) {
      next[definition.fromKey!] = [anchor];
      next[definition.toKey!] = [anchor];
    }
  } else {
    delete next[definition.fromKey!];
    delete next[definition.toKey!];
    if (anchor) next[`${definition.key}__anchor`] = [anchor];
    const bounds = dateFilterBounds(operator, anchor);
    if (bounds.from) next[definition.fromKey!] = [bounds.from];
    if (bounds.to) next[definition.toKey!] = [bounds.to];
  }
  return next;
}

function updateCondition(
  conditions: ToolbarConditionFilters,
  value: ToolbarFilterCondition,
) {
  const existing = conditions.value.some(
    (condition) => condition.fieldKey === value.fieldKey,
  );
  conditions.onChange(
    existing
      ? conditions.value.map((condition) =>
          condition.fieldKey === value.fieldKey ? value : condition,
        )
      : [...conditions.value, value],
  );
}

function ChoiceConditionEditor({
  field,
  condition,
  conditions,
}: {
  field: ToolbarConditionFilters["fields"][number];
  condition?: ToolbarFilterCondition;
  conditions: ToolbarConditionFilters;
}) {
  const options = field.options ?? [];
  return (
    <SearchableSelectInline<DataTableFilterOption<string>>
      items={options}
      value={options.filter((option) =>
        condition?.values.includes(option.value),
      )}
      onValueChange={(selected) =>
        updateCondition(conditions, {
          fieldKey: field.key,
          operator: condition?.operator ?? "any",
          values: selected.map((option) => option.value),
        })
      }
      getItemId={(option) => option.value}
      getItemLabel={(option) => option.label}
      searchPlaceholder={`Search ${field.label.toLowerCase()}...`}
      multiSelect
    />
  );
}

function TextConditionEditor({
  field,
  conditions,
  onDone,
}: {
  field: ToolbarConditionFilters["fields"][number];
  conditions: ToolbarConditionFilters;
  onDone: () => void;
}) {
  const existing = conditions.value.find((item) => item.fieldKey === field.key);
  const [text, setText] = React.useState(existing?.values[0] ?? "");
  const apply = () => {
    if (!text.trim()) return;
    updateCondition(conditions, {
      fieldKey: field.key,
      operator: existing?.operator ?? "contains",
      values: [text],
    });
    onDone();
  };
  return (
    <div className="space-y-2 p-3">
      <Input
        aria-label={`${field.label} contains`}
        placeholder="Enter text…"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") apply();
        }}
      />
      <Button
        type="button"
        size="sm"
        className="w-full"
        disabled={!text.trim()}
        onClick={apply}
      >
        Apply filter
      </Button>
    </div>
  );
}

export function ToolbarAddFilter(props: ToolbarFiltersProps) {
  const [open, setOpen] = useRemountPersistentState(
    `${props.persistenceKey}:add`,
    false,
  );
  React.useEffect(() => {
    if (props.openOnMount) { setOpen(true); props.onShortcutHandled?.(); }
  }, [props.openOnMount, props.onShortcutHandled, setOpen]);
  const [query, setQuery] = React.useState("");
  const [activeField, setActiveField] = useRemountPersistentState<
    string | null
  >(`${props.persistenceKey}:active-field`, null);
  const listRef = React.useRef<HTMLDivElement>(null);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const backRef = React.useRef<HTMLButtonElement>(null);
  const narrow = useMediaQuery("(max-width: 639px)");
  const mobileDefinition = narrow ? props.definitions.find((item) => item.key === activeField) : undefined;
  const mobileField = narrow ? props.conditions?.fields.find((item) => `question:${item.key}` === activeField) : undefined;
  const viewingMobileEditor = Boolean(mobileDefinition || mobileField);
  React.useEffect(() => { if (viewingMobileEditor) backRef.current?.focus(); }, [viewingMobileEditor]);
  const matches = (label: string) =>
    label.toLowerCase().includes(query.trim().toLowerCase());
  const optionResults = query.trim() ? props.definitions
    .filter(definition => definition.filterable !== false && !matches(definition.label) && !props.customContent?.[definition.key])
    .flatMap(definition => (definition.options ?? []).filter(option =>
      query.trim().toLowerCase().split(/\s+/).every(term => `${definition.label} ${option.label}`.toLowerCase().includes(term))
    ).map(option => ({definition, option}))) : [];
  const definitions = props.definitions.filter(
    (definition) =>
      definition.filterable !== false && matches(definition.label),
  );
  const fields =
    props.conditions?.fields.filter((field) => matches(field.label)) ?? [];
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        if (next && !open) {
          setActiveField(null);
          setQuery("");
        }
        setOpen(next);
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          data-shortcut-add-filter
          aria-keyshortcuts="F"
          variant="outline"
          size="sm"
          className="h-8 rounded-full text-xs"
        >
          <Plus className="mr-1 h-3.5 w-3.5" />
          Add filter
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-[min(320px,90vw)] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto p-0"
        collisionPadding={8}
        onFocusCapture={(event) => {
          if (event.target === event.currentTarget) searchRef.current?.focus();
        }}
      >
        {viewingMobileEditor ? (
          <>
            <Button ref={backRef} variant="ghost" size="sm" type="button" className="m-1"
              onClick={() => setActiveField(null)}>
              <ChevronLeft aria-hidden className="size-4" /> Back to filters
            </Button>
            {mobileDefinition && <FilterValueEditor {...props} definition={mobileDefinition} />}
            {mobileField && props.conditions && (mobileField.type === "text" ? (
              <TextConditionEditor field={mobileField} conditions={props.conditions} onDone={() => setOpen(false)} />
            ) : (
              <ChoiceConditionEditor field={mobileField}
                condition={props.conditions.value.find((condition) => condition.fieldKey === mobileField.key)}
                conditions={props.conditions} />
            ))}
          </>
        ) : <Command shouldFilter={false} loop label="Search filters" onKeyDown={event => {
          if (optionResults.length && event.key !== "Escape") event.stopPropagation();
        }}>
          <CommandInput
            ref={searchRef}
            aria-label="Search filters"
            placeholder="Search filters…"
            value={query}
            onValueChange={setQuery}
            onKeyDown={(event) => {
              if (optionResults.length) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const fields =
                  listRef.current?.querySelectorAll<HTMLElement>(
                    '[role="menuitem"], [role="option"]',
                  );
                (event.key === "ArrowUp"
                  ? fields?.[fields.length - 1]
                  : fields?.[0]
                )?.focus();
              }
              if (event.key !== "Escape") event.stopPropagation();
            }}
          />
          <div ref={listRef} className="max-h-80 overflow-y-auto p-1">
            {optionResults.length > 0 && <CommandList><CommandGroup>
              {optionResults.map(({definition, option}) => {
                const values = props.filters[definition.key] ?? [];
                const selected = values.some(value => String(value) === String(option.value));
                return <CommandItem key={`${definition.key}:${String(option.value)}`} value={`${definition.key}:${String(option.value)}`} aria-label={`${definition.label} → ${option.label}`} className="gap-2" onSelect={() => {
                  const next = {...props.filters};
                  const updated = selected ? values.filter(value => String(value) !== String(option.value)) : [...values, option.value];
                  if(updated.length) next[definition.key] = updated;
                  else delete next[definition.key];
                  props.onChange(next);
                }}>
                  <Check aria-hidden className={`size-4 shrink-0 ${selected ? 'opacity-100' : 'opacity-0'}`} />
                  <span className="flex min-w-0 flex-wrap items-center gap-1.5"><span className="text-muted-foreground">{definition.label}</span><ChevronRight aria-hidden className="size-3 text-muted-foreground" />{option.label}</span>
                </CommandItem>;
              })}
            </CommandGroup></CommandList>}

            {definitions.map((definition) => narrow ? (
              <DropdownMenuItem key={definition.key} onSelect={(event) => {
                event.preventDefault();
                setActiveField(definition.key);
              }}>{definition.label}<ChevronRight aria-hidden className="ml-auto size-4" /></DropdownMenuItem>
            ) : (
              <DropdownMenuSub
                key={definition.key}
                open={activeField === definition.key}
                onOpenChange={(next) =>
                  setActiveField((current) =>
                    next
                      ? definition.key
                      : current === definition.key
                        ? null
                        : current,
                  )
                }
                persistOpenOnRemountKey={`${props.persistenceKey}:${definition.key}`}
              >
                <DropdownMenuSubTrigger>
                  {definition.label}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent
                  onFocusOutside={(event) => event.preventDefault()}
                  className="w-[min(320px,90vw)] p-0"
                >
                  <FilterValueEditor {...props} definition={definition} />
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ))}
            {fields.length ? (
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                {props.conditions?.label ?? "Question answers"}
              </DropdownMenuLabel>
            ) : null}
            {fields.map((field) => narrow ? (
              <DropdownMenuItem key={field.key} onSelect={(event) => {
                event.preventDefault();
                setActiveField(`question:${field.key}`);
              }}>{field.label}<ChevronRight aria-hidden className="ml-auto size-4" /></DropdownMenuItem>
            ) : (
              <DropdownMenuSub
                key={field.key}
                open={activeField === `question:${field.key}`}
                onOpenChange={(next) =>
                  setActiveField((current) =>
                    next
                      ? `question:${field.key}`
                      : current === `question:${field.key}`
                        ? null
                        : current,
                  )
                }
                persistOpenOnRemountKey={`${props.persistenceKey}:question:${field.key}`}
              >
                <DropdownMenuSubTrigger>{field.label}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent
                  onFocusOutside={(event) => event.preventDefault()}
                  className="w-[min(320px,90vw)] p-0"
                >
                  {field.type === "text" ? (
                    <TextConditionEditor
                      field={field}
                      conditions={props.conditions!}
                      onDone={() => setOpen(false)}
                    />
                  ) : (
                    <ChoiceConditionEditor
                      field={field}
                      condition={props.conditions!.value.find(
                        (condition) => condition.fieldKey === field.key,
                      )}
                      conditions={props.conditions!}
                    />
                  )}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ))}
            {!definitions.length && !fields.length && !optionResults.length ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No filters found
              </p>
            ) : null}
          </div>
        </Command>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ToolbarFilterPills(
  props: ToolbarFiltersProps & {
    trailingContent?: React.ReactNode;
    hideClear?: boolean;
    showDeletedActive?: boolean;
    clearDeleted?: () => void;
  },
) {
  const [draftField, setDraftField] = React.useState<string | null>(null);
  React.useEffect(() => {
    setDraftField(null);
  }, [props.clearVersion]);
  const nodes: React.ReactElement[] = [];
  const definitions = props.definitions.filter(
    (definition) => definition.filterable !== false,
  );
  const remove = (definition: DataTableFilterDefinition) => {
    const next = { ...props.filters };
    definitionKeys(definition).forEach((key) => delete next[key]);
    return next;
  };
  for (const definition of definitions) {
    if (
      draftField !== definition.key &&
      !definitionKeys(definition).some((key) => props.filters[key]?.length)
    )
      continue;
    const isDateRange =
      definition.type === "date-range" &&
      !!definition.fromKey &&
      !!definition.toKey;
    const useRelativeDateEditor = isDateRange && props.editingSavedView;
    const operators = isDateRange
      ? DATE_FILTER_OPERATORS
      : definition.choiceOperators
        ? CHOICE_FILTER_OPERATORS
        : undefined;
    const operator = String(
      props.filters[`${definition.key}__operator`]?.[0] ??
        (isDateRange || definition.type === "number-range"
          ? "between"
          : definition.choiceOperators
            ? "any"
            : definition.type === "date"
              ? "on"
              : "contains any"),
    );
    nodes.push(
      <FilterPill
        key={definition.key}
        field={{ value: definition.key, label: definition.label }}
        fields={definitions
          .filter(
            (other) =>
              other.key === definition.key ||
              !definitionKeys(other).some((key) => props.filters[key]?.length),
          )
          .map((other) => ({ value: other.key, label: other.label }))}
        onFieldChange={(key) => {
          if (key === definition.key) return;
          const target = definitions.find((other) => other.key === key);
          const next = remove(definition);
          setDraftField(key);
          // Preserve valid selections when moving between choice fields; ranges keep their own units.
          if (target && !definition.type && !target.type) {
            const values = (props.filters[definition.key] ?? []).filter(
              (value) =>
                target.options?.some(
                  (option) => String(option.value) === String(value),
                ),
            );
            if (values.length) next[key] = values;
          }
          props.onChange(next);
        }}
        operator={operator}
        operators={operators}
        onOperatorChange={(value) =>
          props.onChange(
            isDateRange
              ? changeDateOperator(definition, props.filters, value, props.dateFilterTimezone)
              : { ...props.filters, [`${definition.key}__operator`]: [value] },
          )
        }
        value={
          useRelativeDateEditor ? (
            relativeDateLabel(getRelativeDateToken(props.filters[`${definition.key}__relative`]?.[0])) ||
            filterSummary(definition, props.filters) || "Select a relative date…"
          ) : isDateRange ? (
            <DateFilterSegments {...props} definition={definition} />
          ) : (
            filterSummary(definition, props.filters) || "Select values…"
          )
        }
        valueEditor={
          isDateRange && !useRelativeDateEditor ? undefined : (
            <FilterValueEditor {...props} definition={definition} />
          )
        }
        onRemove={() => {
          setDraftField(null);
          props.onChange(remove(definition));
        }}
      />,
    );
  }
  const conditions = props.conditions;
  for (const condition of conditions?.value ?? []) {
    const field = conditions!.fields.find(
      (item) => item.key === condition.fieldKey,
    );
    const update = (next: ToolbarFilterCondition) =>
      conditions!.onChange(
        conditions!.value.map((item) =>
          item.fieldKey === condition.fieldKey ? next : item,
        ),
      );
    const operators =
      field?.type === "text" ? TEXT_FILTER_OPERATORS : CHOICE_FILTER_OPERATORS;
    nodes.push(
      <FilterPill
        key={`condition:${condition.fieldKey}`}
        field={{
          value: condition.fieldKey,
          label: field?.label ?? "Unavailable question",
        }}
        fields={conditions!.fields
          .filter(
            (item) =>
              item.key === condition.fieldKey ||
              !conditions!.value.some((other) => other.fieldKey === item.key),
          )
          .map((item) => ({ value: item.key, label: item.label }))}
        onFieldChange={(key) => {
          if (key === condition.fieldKey) return;
          const target = conditions!.fields.find((item) => item.key === key);
          update({
            fieldKey: key,
            operator: target?.type === "text" ? "contains" : "any",
            values: [],
          });
        }}
        operator={condition.operator}
        operators={operators}
        onOperatorChange={(operator) =>
          update({ ...condition, operator: operator as ToolbarFilterOperator })
        }
        value={
          field?.type === "text" ? (
            <InlineFilterText
              key={condition.fieldKey}
              label={`${field.label} ${operators.find((item) => item.value === condition.operator)?.label ?? "contains"}`}
              value={condition.values[0] ?? ""}
              onChange={(value) => update({ ...condition, values: [value] })}
            />
          ) : (
            condition.values
              .map(
                (value) =>
                  field?.options?.find((option) => option.value === value)
                    ?.label ?? "Unavailable choice",
              )
              .join(", ") || "Select values…"
          )
        }
        valueEditor={
          field?.type === "choice" ? (
            <ChoiceConditionEditor
              field={field}
              condition={condition}
              conditions={conditions!}
            />
          ) : undefined
        }
        onRemove={() =>
          conditions!.onChange(
            conditions!.value.filter(
              (item) => item.fieldKey !== condition.fieldKey,
            ),
          )
        }
      />,
    );
  }
  if (props.showDeletedActive)
    nodes.push(
      <div
        key="deleted"
        className="inline-flex items-center rounded-full border px-3 text-xs"
      >
        Show deleted
        <Button
          size="sm"
          variant="ghost"
          aria-label="Clear show deleted"
          onClick={props.clearDeleted}
        >
          ×
        </Button>
      </div>,
    );
  if (!nodes.length && !props.trailingContent) return null;
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-2"
      aria-label="Active filters"
    >
      {nodes.map((node, index) => (
        <React.Fragment key={node.key}>
          {index ? (
            <span className="text-[10px] font-medium text-muted-foreground">
              AND
            </span>
          ) : null}
          {node}
        </React.Fragment>
      ))}
      {props.trailingContent}
      {nodes.length && !props.hideClear ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 text-xs"
          onClick={() => {
            setDraftField(null);
            props.onChange({});
            conditions?.onChange([]);
            props.clearDeleted?.();
          }}
        >
          Clear filters
        </Button>
      ) : null}
    </div>
  );
}
