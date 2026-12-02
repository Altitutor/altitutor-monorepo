'use client';

import { useState } from 'react';
import { ArrowDownWideNarrow, Filter, MoreHorizontal, Plus, Search, Table2, X } from 'lucide-react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, Popover, PopoverContent, PopoverTrigger, SearchableSelect } from '@altitutor/ui';
import { cn } from '@/shared/utils';
import type { DatabaseCellValue, DatabaseViewConfig, WorkspaceDatabaseField, WorkspaceDatabaseView } from '../contract';
import { DatabaseFieldInput } from './DatabaseFieldInput';
import { formatDatabaseValue } from './DatabaseCellEditor';

export const emptyDatabaseView = { sort: null, filter: null } satisfies DatabaseViewConfig;

const sortDirections = [{ id: 'asc', label: 'Ascending' }, { id: 'desc', label: 'Descending' }] as const;
const filterOperators = [{ id: 'equals', label: 'Equals' }, { id: 'contains', label: 'Contains' }, { id: 'empty', label: 'Is empty' }] as const;

function ViewSort({ fields, sort, onChange }: {
  fields: WorkspaceDatabaseField[];
  sort: DatabaseViewConfig['sort'];
  onChange: (next: DatabaseViewConfig['sort']) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild><Button type="button" variant={sort ? 'secondary' : 'ghost'} size="sm" className="h-8 gap-1.5"><ArrowDownWideNarrow className="size-4" /> Sort</Button></PopoverTrigger>
      <PopoverContent align="end" className="grid w-64 gap-2">
        <SearchableSelect items={fields} value={fields.find((field) => field.id === sort?.fieldId) ?? null}
          ariaLabel="Sort column" placeholder="Choose column" allowClear clearLabel="No sort" fullWidth
          onValueChange={(field) => onChange(field ? { fieldId: field.id, direction: sort?.direction ?? 'asc' } : null)}
          getItemId={(field) => field.id} getItemLabel={(field) => field.name} />
        {sort && <SearchableSelect items={[...sortDirections]} value={sortDirections.find(({ id }) => id === sort.direction) ?? null}
          ariaLabel="Sort direction" fullWidth onValueChange={(direction) => { if (direction) onChange({ ...sort, direction: direction.id }); }}
          getItemId={(item) => item.id} getItemLabel={(item) => item.label} />}
      </PopoverContent>
    </Popover>
  );
}

function FilterSettings({ fields, filter, schemaRevision, onChange }: {
  fields: WorkspaceDatabaseField[];
  filter: DatabaseViewConfig['filter'];
  schemaRevision: number;
  onChange: (next: DatabaseViewConfig['filter'], baseSchemaRevision: number) => void;
}) {
  const [baseSchemaRevision] = useState(schemaRevision);
  const [field, setField] = useState(fields.find((item) => item.id === filter?.fieldId) ?? null);
  const [operator, setOperator] = useState<NonNullable<DatabaseViewConfig['filter']>['operator']>(filter?.operator ?? 'equals');
  const [value, setValue] = useState<DatabaseCellValue>(filter?.value ?? null);
  const operators = filterOperators.filter((item) => item.id !== 'contains' || ['text', 'url', 'select'].includes(field?.type ?? ''));
  return (
    <form className="grid gap-2" onSubmit={(event) => {
      event.preventDefault();
      if (field) onChange({ fieldId: field.id, operator, value: operator === 'empty' ? null : value }, baseSchemaRevision);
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
        {filter && <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null, baseSchemaRevision)}>Clear filter</Button>}
        <Button type="submit" size="sm" disabled={!field || (operator !== 'empty' && (value === null || value === ''))}>Apply</Button>
      </div>
    </form>
  );
}

function ViewFilter(props: {
  fields: WorkspaceDatabaseField[];
  filter: DatabaseViewConfig['filter'];
  schemaRevision: number;
  onChange: (next: DatabaseViewConfig['filter'], baseSchemaRevision: number) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button type="button" variant={props.filter ? 'secondary' : 'ghost'} size="sm" className="h-8 gap-1.5"><Filter className="size-4" /> Filter</Button></PopoverTrigger>
      {open && <PopoverContent align="end" className="w-72">
        <FilterSettings {...props} onChange={(next, baseSchemaRevision) => { props.onChange(next, baseSchemaRevision); setOpen(false); }} />
      </PopoverContent>}
    </Popover>
  );
}

export function DatabaseViewToolbar({ views, selectedView, config, fields, search, mutable, dirty, trash, schemaRevision, savedViewChanged, onView, onConfig, onSearch, onNewView, onSaveView, onReloadView, onRenameView, onRemoveView, onTrash }: {
  views: WorkspaceDatabaseView[];
  selectedView: WorkspaceDatabaseView | null;
  config: DatabaseViewConfig;
  fields: WorkspaceDatabaseField[];
  search: string;
  mutable: boolean;
  dirty: boolean;
  trash: boolean;
  schemaRevision: number;
  savedViewChanged: boolean;
  onView: (id: string | null) => void;
  onConfig: (config: DatabaseViewConfig, baseSchemaRevision?: number) => void;
  onSearch: (search: string) => void;
  onNewView: () => void;
  onSaveView: () => void;
  onReloadView: () => void;
  onRenameView: () => void;
  onRemoveView: () => void;
  onTrash: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-3 py-1.5">
      <nav aria-label="Database views" className="flex min-w-0 max-w-full items-center gap-1 overflow-x-auto">
        {!trash && (
          <>
            <Button type="button" variant={!selectedView ? 'secondary' : 'ghost'} size="sm" className="h-8 shrink-0 gap-1.5" aria-pressed={!selectedView} onClick={() => onView(null)}>
              <Table2 className="size-4" /> All records
            </Button>
            {views.map((view) => (
              <Button key={view.id} type="button" variant={selectedView?.id === view.id ? 'secondary' : 'ghost'} size="sm"
                className="h-8 max-w-48 shrink-0" aria-pressed={selectedView?.id === view.id} onClick={() => onView(view.id)}>
                <span className="truncate">{view.name}</span>
              </Button>
            ))}
            <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label="Add view" disabled={!mutable} onClick={onNewView}><Plus className="size-4" /></Button>
          </>
        )}
        {trash && <span className="py-1.5 text-sm font-medium">Trashed records</span>}
      </nav>
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {savedViewChanged && !trash && <div className="flex items-center gap-1">
          <span role="status" className="text-xs text-muted-foreground">Saved view changed</span>
          <Button type="button" variant="ghost" size="sm" className="h-8" disabled={!mutable} onClick={onReloadView}>Reload saved view</Button>
        </div>}
        {selectedView && dirty && !trash && !savedViewChanged && <Button type="button" variant="ghost" size="sm" className="h-8" disabled={!mutable} onClick={onSaveView}>Save view</Button>}
        {selectedView && !trash && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Saved view actions" disabled={!mutable}><MoreHorizontal className="size-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={onRenameView}>Rename view</DropdownMenuItem>
              <DropdownMenuItem onSelect={onRemoveView}>Remove view</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {fields.length > 0 && !trash && <ViewFilter key={selectedView?.id ?? 'all-records'} fields={fields} filter={config.filter} schemaRevision={schemaRevision}
          onChange={(filter, baseSchemaRevision) => onConfig({ ...config, filter }, baseSchemaRevision)} />}
        {fields.length > 0 && !trash && <ViewSort fields={fields} sort={config.sort} onChange={(sort) => onConfig({ ...config, sort })} />}
        <div className="relative w-44">
          <Search className="pointer-events-none absolute left-2 top-2 size-4 text-muted-foreground" />
          <Input aria-label="Search records" value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Search records" maxLength={150}
            className={cn('h-8 pl-8', search && 'pr-7')} />
          {!!search && <Button type="button" variant="ghost" size="icon" className="absolute right-1 top-1 size-6" aria-label="Clear search" onClick={() => onSearch('')}><X className="size-3" /></Button>}
        </div>
        {trash && <Button type="button" variant="ghost" size="sm" className="h-8" onClick={onTrash}>Back to records</Button>}
      </div>
    </div>
  );
}
