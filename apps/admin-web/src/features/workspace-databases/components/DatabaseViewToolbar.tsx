'use client';

import { useRef, useState } from 'react';
import { ArrowDownWideNarrow, CalendarDays, Check, Filter, Kanban, MoreHorizontal, Pencil, Plus, Search, Table2, Trash2, X } from 'lucide-react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, Popover, PopoverAnchor, PopoverContent, PopoverTrigger, SearchableSelect, SearchableSelectInline } from '@altitutor/ui';
import { cn } from '@/shared/utils';
import type { DatabaseCellValue, DatabaseViewConfig, DatabaseViewLayout, WorkspaceDatabaseField, WorkspaceDatabaseView } from '../contract';
import { DatabaseFieldInput } from './DatabaseFieldInput';
import { formatDatabaseValue } from './DatabaseCellEditor';
import { InlineDatabaseName } from './InlineDatabaseName';

export const emptyDatabaseView: DatabaseViewConfig = { sort: null, filter: null };

const sortDirections = [{ id: 'asc', label: 'Ascending' }, { id: 'desc', label: 'Descending' }] as const;
const viewIcons = { table: Table2, board: Kanban, timeline: CalendarDays };
const filterOperators = [{ id: 'equals', label: 'Equals' }, { id: 'contains', label: 'Contains' }, { id: 'empty', label: 'Is empty' }] as const;

function ViewSort({ fields, sort, onChange }: {
  fields: WorkspaceDatabaseField[];
  sort: DatabaseViewConfig['sort'];
  onChange: (next: DatabaseViewConfig['sort']) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label="Sort" title="Sort" className={cn('size-8 rounded-full', sort && 'bg-muted')}>
          <ArrowDownWideNarrow className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-56 gap-1 p-1.5" aria-label="Sort records">
        <div className="max-h-60 overflow-auto">
          {fields.map((field) => (
            <Button key={field.id} type="button" variant="ghost" size="sm"
              className={cn('w-full justify-start gap-2', field.id === sort?.fieldId && 'bg-muted')}
              aria-pressed={field.id === sort?.fieldId}
              onClick={() => onChange({ fieldId: field.id, direction: sort?.direction ?? 'asc' })}>
              <span className="flex-1 truncate text-left">{field.name}</span>
              {field.id === sort?.fieldId && <Check className="size-4 shrink-0" />}
            </Button>
          ))}
        </div>
        {sort && <div className="grid gap-1 border-t pt-1">
          {sortDirections.map(({ id, label }) => (
            <Button key={id} type="button" variant="ghost" size="sm" aria-pressed={sort.direction === id}
              className={cn('justify-start', sort.direction === id && 'bg-muted')}
              onClick={() => onChange({ ...sort, direction: id })}>{label}</Button>
          ))}
          <Button type="button" variant="ghost" size="sm" className="justify-start" onClick={() => onChange(null)}>Clear sort</Button>
        </div>}
      </PopoverContent>
    </Popover>
  );
}

function FilterSettings({ fields, filter, onChange }: {
  fields: WorkspaceDatabaseField[];
  filter: DatabaseViewConfig['filter'];
  onChange: (next: DatabaseViewConfig['filter']) => void;
}) {
  const [field, setField] = useState(fields.find((item) => item.id === filter?.fieldId) ?? null);
  const [operator, setOperator] = useState<NonNullable<DatabaseViewConfig['filter']>['operator']>(filter?.operator ?? 'equals');
  const [value, setValue] = useState<DatabaseCellValue>(filter?.value ?? null);
  const operators = filterOperators.filter((item) => item.id !== 'contains' || ['text', 'url', 'select'].includes(field?.type ?? ''));
  return (
    <form className="grid gap-2" onSubmit={(event) => {
      event.preventDefault();
      if (field) onChange({ fieldId: field.id, operator, value: operator === 'empty' ? null : value });
    }}>
      <SearchableSelect items={fields} value={field} ariaLabel="Filter column" placeholder="Choose column" fullWidth
        onValueChange={(next) => { setField(next); setValue(null); setOperator('equals'); }}
        getItemId={(item) => item.id} getItemLabel={(item) => item.name} />
      <SearchableSelect items={[...operators]} value={operators.find(({ id }) => id === operator) ?? null}
        ariaLabel="Filter operator" fullWidth onValueChange={(next) => { if (next) { setOperator(next.id); setValue(null); } }}
        getItemId={(item) => item.id} getItemLabel={(item) => item.label} />
      {field && operator !== 'empty' && (operator === 'contains'
        ? <Input aria-label="Filter value" placeholder="Find text" value={formatDatabaseValue(value)} maxLength={100} onChange={(event) => setValue(event.target.value)} />
        : <DatabaseFieldInput field={{ ...field, name: 'Filter value' }} value={value} onChange={setValue} />)}
      <div className="flex justify-end gap-2">
        {filter && <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>Clear filter</Button>}
        <Button type="submit" size="sm" disabled={!field || (operator !== 'empty' && (value === null || value === ''))}>Apply</Button>
      </div>
    </form>
  );
}

function ViewFilter(props: {
  fields: WorkspaceDatabaseField[];
  filter: DatabaseViewConfig['filter'];
  onChange: (next: DatabaseViewConfig['filter']) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label="Filter" title="Filter" className={cn('size-8 rounded-full', props.filter && 'bg-muted')}>
          <Filter className="size-4" />
        </Button>
      </PopoverTrigger>
      {open && <PopoverContent align="end" className="w-[22rem] max-w-[calc(100vw-2rem)]">
        <FilterSettings {...props} onChange={(next) => { props.onChange(next); setOpen(false); }} />
      </PopoverContent>}
    </Popover>
  );
}

const layoutLabels = { table: 'Table', board: 'Board', timeline: 'Timeline' } as const;

function ViewLayoutPicker({ fields, onSelect }: { fields: WorkspaceDatabaseField[]; onSelect: (layout: DatabaseViewLayout) => void }) {
  const choices: { layout: DatabaseViewLayout; label: string }[] = [{ layout: { type: 'table' }, label: 'Table' }];
  for (const field of fields) {
    if (field.type === 'select') choices.push({ layout: { type: 'board', fieldId: field.id }, label: `Board · ${field.name}` });
    if (field.type === 'date') choices.push({ layout: { type: 'timeline', fieldId: field.id }, label: `Timeline · ${field.name}` });
  }
  return (
    <SearchableSelectInline items={choices} value={null} searchPlaceholder="Find a view layout" getItemLabel={(choice) => choice.label}
      getItemId={({ layout }) => layout.type === 'table' ? 'table' : `${layout.type}:${layout.fieldId}`}
      renderItem={({ layout, label }) => {
        const Icon = viewIcons[layout.type];
        return <span className="flex min-w-0 items-center gap-2"><Icon className="size-4 shrink-0" /><span className="truncate">{label}</span></span>;
      }}
      onValueChange={(choice) => { if (choice) onSelect(choice.layout); }} />
  );
}

export function DatabaseViewToolbar({ views, selectedView, config, fields, search, mutable, trash, schemaRevision,
  onView, onConfig, onSearch, onNewView, onConfigureView, onRenameView, onRemoveView, onTrash }: {
  views: WorkspaceDatabaseView[];
  selectedView: WorkspaceDatabaseView | null;
  config: DatabaseViewConfig;
  fields: WorkspaceDatabaseField[];
  search: string;
  mutable: boolean;
  trash: boolean;
  schemaRevision: number;
  onView: (id: string | null) => void;
  onConfig: (config: DatabaseViewConfig) => void;
  onSearch: (search: string) => void;
  onNewView: (layout: DatabaseViewLayout, defaultName: string, schemaRevision: number) => void;
  onConfigureView: (view: WorkspaceDatabaseView, layout: DatabaseViewLayout, schemaRevision: number) => void;
  onRenameView: (view: WorkspaceDatabaseView, name: string, schemaRevision: number) => void;
  onRemoveView: () => void;
  onTrash: () => void;
}) {
  const [adding, setAdding] = useState<number>();
  const [layoutPicker, setLayoutPicker] = useState<{ viewId: string; revision: number }>();
  const [renaming, setRenaming] = useState<{ viewId: string; revision: number }>();
  const afterViewMenu = useRef<() => void>(null);

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-3 py-1.5">
      <nav aria-label="Database views" className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto">
        {!trash && <>
          <Button type="button" variant="ghost" size="sm" className={cn('h-8 shrink-0 gap-1.5', !selectedView && 'bg-muted')}
            aria-pressed={!selectedView} onClick={() => onView(null)}><Table2 className="size-4" /> All records</Button>
          {views.map((view) => {
            const Icon = viewIcons[view.config.layout?.type ?? 'table'];
            const active = selectedView?.id === view.id;
            if (renaming?.viewId === view.id) return <div key={view.id} className="w-40 shrink-0">
              <InlineDatabaseName name={view.name} label="View name" onClose={() => setRenaming(undefined)}
                onSave={(name) => onRenameView(view, name, renaming.revision)} />
            </div>;
            return (
              <Button key={view.id} type="button" variant="ghost" size="sm" className={cn('h-8 max-w-48 shrink-0 gap-1.5', active && 'bg-muted')}
                aria-pressed={active} onClick={() => onView(view.id)}
                onDoubleClick={() => { if (mutable) setRenaming({ viewId: view.id, revision: schemaRevision }); }}>
                <Icon className="size-4 shrink-0" /><span className="truncate">{view.name}</span>
              </Button>
            );
          })}
          <Popover open={adding !== undefined} onOpenChange={(open) => setAdding(open ? schemaRevision : undefined)}>
            <PopoverTrigger asChild>
              <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label="Add view" disabled={!mutable}><Plus className="size-4" /></Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-0">
              <ViewLayoutPicker fields={fields} onSelect={(layout) => {
                if (adding === undefined || !mutable) return;
                onNewView(layout, layoutLabels[layout.type], adding);
                setAdding(undefined);
              }} />
            </PopoverContent>
          </Popover>
        </>}
        {trash && <span className="py-1.5 text-sm font-medium">Trashed records</span>}
      </nav>
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {selectedView && !trash && (
          <Popover open={layoutPicker?.viewId === selectedView.id} onOpenChange={(open) => { if (!open) setLayoutPicker(undefined); }}>
            <PopoverAnchor asChild>
              <div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Saved view actions" disabled={!mutable}><MoreHorizontal className="size-4" /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" onCloseAutoFocus={(event) => {
                    const action = afterViewMenu.current;
                    afterViewMenu.current = null;
                    if (action) {
                      event.preventDefault();
                      action();
                    }
                  }}>
                    <DropdownMenuItem onSelect={() => { afterViewMenu.current = () => setLayoutPicker({ viewId: selectedView.id, revision: schemaRevision }); }}><Table2 className="size-4" /> Change layout</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => { afterViewMenu.current = () => setRenaming({ viewId: selectedView.id, revision: schemaRevision }); }}><Pencil className="size-4" /> Rename view</DropdownMenuItem>
                    <DropdownMenuItem onSelect={onRemoveView} className="text-destructive focus:text-destructive"><Trash2 className="size-4" /> Delete view</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </PopoverAnchor>
            {layoutPicker && <PopoverContent align="end" className="w-64 p-0">
              <ViewLayoutPicker fields={fields} onSelect={(layout) => {
                if (!mutable) return;
                onConfigureView(selectedView, layout, layoutPicker.revision);
                setLayoutPicker(undefined);
              }} />
            </PopoverContent>}
          </Popover>
        )}
        {fields.length > 0 && !trash && <div className="flex items-center rounded-full border">
          <ViewFilter fields={fields} filter={config.filter} onChange={(filter) => onConfig({ ...config, filter })} />
          <ViewSort fields={fields} sort={config.sort} onChange={(sort) => onConfig({ ...config, sort })} />
        </div>}
        <ViewSearch search={search} onSearch={onSearch} />
        {trash && <Button type="button" variant="ghost" size="sm" className="h-8" onClick={onTrash}>Back to records</Button>}
      </div>
    </div>
  );
}

function ViewSearch({ search, onSearch }: { search: string; onSearch: (search: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const searchField = (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground" />
      <Input ref={ref} aria-label="Search records" placeholder="Search records" maxLength={150} value={search}
        className={cn('h-8 pl-8', search && 'pr-8')} onChange={(event) => onSearch(event.target.value)} />
      {search && <Button type="button" variant="ghost" size="icon" className="absolute right-1 top-1 size-6"
        aria-label="Clear search" onClick={() => { onSearch(''); ref.current?.focus(); }}><X className="size-3" /></Button>}
    </div>
  );
  if (!open && search) return <div className="w-44 max-w-full">{searchField}</div>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="icon" aria-label="Search" title="Search records" className="size-8 rounded-full">
          <Search className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 max-w-[calc(100vw-2rem)] p-2" onOpenAutoFocus={(event) => {
        event.preventDefault();
        ref.current?.focus();
      }}>
        {searchField}
      </PopoverContent>
    </Popover>
  );
}
