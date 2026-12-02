'use client';

import { Calculator, CalendarDays, ChevronDown, CircleCheck, ExternalLink, Hash, Link as LinkIcon, List, Maximize2, Plus, Type } from 'lucide-react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@altitutor/ui';
import type { DatabaseFieldType, WorkspaceDatabaseField, WorkspaceDatabaseRecord } from '../contract';
import type { DatabaseCellWrites } from '../hooks/useDatabaseCellWrites';
import { DatabaseCellEditor } from './DatabaseCellEditor';

export const databaseFieldLabels: Record<DatabaseFieldType, string> = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  checkbox: 'Checkbox',
  select: 'Single select',
  url: 'URL',
  file: 'Files link',
  formula: 'Formula',
};

const fieldIcons = {
  text: Type,
  number: Hash,
  date: CalendarDays,
  checkbox: CircleCheck,
  select: List,
  url: LinkIcon,
  file: ExternalLink,
  formula: Calculator,
};

export function DatabaseRecordsTable({ fields, records, pageOffset, edits, readOnly, canEditSchema, onOpen, onAddField, onConfigureField, onRenameField, onRemoveField, onSort }: {
  fields: WorkspaceDatabaseField[];
  records: WorkspaceDatabaseRecord[];
  pageOffset: number;
  edits: DatabaseCellWrites;
  readOnly: boolean;
  canEditSchema: boolean;
  onOpen: (recordId: string, number: number) => void;
  onAddField: () => void;
  onConfigureField: (field: WorkspaceDatabaseField) => void;
  onRenameField: (field: WorkspaceDatabaseField) => void;
  onRemoveField: (field: WorkspaceDatabaseField) => void;
  onSort: (field: WorkspaceDatabaseField, direction: 'asc' | 'desc') => void;
}) {
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-auto">
      <table className="w-full table-auto border-separate border-spacing-0 text-left text-sm">
        <thead className="sticky top-0 z-10 bg-muted">
          <tr>
            <th scope="col" className="sticky left-0 z-10 w-16 border-b border-r bg-muted px-3 py-2 text-center text-xs font-medium text-muted-foreground" aria-label="Record number">#</th>
            {fields.map((field) => {
              const Icon = fieldIcons[field.type];
              return (
                <th key={field.id} scope="col" className="min-w-44 max-w-80 border-b border-r px-1.5 py-1 font-medium">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button" variant="ghost" size="sm" className="h-7 w-full justify-start gap-2 px-1.5 text-left"
                        title={databaseFieldLabels[field.type]} aria-label={`${field.name} column actions`}
                      >
                        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="max-w-56 truncate">{field.name}</span>
                        <ChevronDown className="ml-auto size-3 shrink-0 text-muted-foreground" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      <DropdownMenuItem onSelect={() => onSort(field, 'asc')}>Sort ascending</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => onSort(field, 'desc')}>Sort descending</DropdownMenuItem>
                      {!readOnly && (
                        <>
                          {field.type === 'formula' && <DropdownMenuItem disabled={!canEditSchema} onSelect={() => onConfigureField(field)}>Configure formula</DropdownMenuItem>}
                          <DropdownMenuItem disabled={!canEditSchema} onSelect={() => onRenameField(field)}>Rename column</DropdownMenuItem>
                          <DropdownMenuItem disabled={!canEditSchema} onSelect={() => onRemoveField(field)}>Remove column</DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </th>
              );
            })}
            <th scope="col" className="w-full min-w-28 border-b px-1.5 py-1 font-medium">
              {!readOnly && <Button type="button" variant="ghost" size="sm" className="h-7 gap-1.5 text-muted-foreground" disabled={!canEditSchema} onClick={onAddField}><Plus className="size-3.5" /> Add column</Button>}
            </th>
          </tr>
        </thead>
        <tbody>
          {records.map((record, index) => {
            const number = pageOffset + index + 1;
            return (
              <tr key={record.id} className="group hover:bg-muted/20">
                <th scope="row" className="sticky left-0 z-[2] border-b border-r bg-background px-1 py-0.5 text-center font-normal text-muted-foreground group-hover:bg-muted">
                  <Button
                    type="button" variant="ghost" size="sm" className="h-7 w-full px-1 text-xs tabular-nums"
                    aria-label={`Open record ${number}`} onClick={() => onOpen(record.id, number)}
                  >
                    {number}<Maximize2 className="ml-1 size-3 opacity-60" />
                  </Button>
                </th>
                {fields.map((field) => (
                  <td key={field.id} className="max-w-80 border-b border-r px-0.5 py-0.5">
                    <DatabaseCellEditor recordId={record.id} field={field} cell={record.cells[field.id]} edits={edits} readOnly={readOnly} rowLabel={`record ${number}`} />
                  </td>
                ))}
                <td className="border-b" />
              </tr>
            );
          })}
        </tbody>
      </table>
      {!records.length && <p className="px-4 py-8 text-sm text-muted-foreground">No matching records.</p>}
    </div>
  );
}
