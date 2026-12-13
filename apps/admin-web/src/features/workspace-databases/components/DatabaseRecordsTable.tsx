'use client';

import { useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, Copy, List, Maximize2, Pencil, Plus, Settings2, Trash2 } from 'lucide-react';
import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
  Popover, PopoverAnchor, PopoverContent, PopoverTrigger,
} from '@altitutor/ui';
import type { CreateDatabaseSelectOption, DatabaseColumnSettings, WorkspaceDatabaseField, WorkspaceDatabaseRecord } from '../contract';
import type { DatabaseCellWrites } from '../hooks/useDatabaseCellWrites';
import { DatabaseCellEditor, formatDatabaseValue } from './DatabaseCellEditor';
import { databaseColumnLabel, DatabaseColumnIcon, DatabaseColumnPicker } from './DatabaseColumnPicker';
import { InlineDatabaseName } from './InlineDatabaseName';

export type DatabaseColumnAnchor = { fieldId: string; side: 'before' | 'after' };

type TableProps = {
  fields: WorkspaceDatabaseField[];
  records: WorkspaceDatabaseRecord[];
  pageOffset: number;
  groupField?: WorkspaceDatabaseField;
  visibleColumnIds?: string[];
  onCreateOption?: (operation: CreateDatabaseSelectOption) => void;
  onEditOptions: (field: WorkspaceDatabaseField, schemaRevision: number) => void;
  edits: DatabaseCellWrites;
  readOnly: boolean;
  canEditSchema: boolean;
  busy: boolean;
  schemaRevision: number;
  onOpen: (recordId: string, number: number) => void;
  onDuplicate: (record: WorkspaceDatabaseRecord) => void;
  onDeleteRecord: (record: WorkspaceDatabaseRecord) => void;
  onAddField: (settings: DatabaseColumnSettings, label: string, anchor: DatabaseColumnAnchor | null, schemaRevision: number) => void;
  onChangeField: (field: WorkspaceDatabaseField, settings: DatabaseColumnSettings, schemaRevision: number) => void;
  onMoveField: (field: WorkspaceDatabaseField, direction: 'left' | 'right') => void;
  onConfigureField: (field: WorkspaceDatabaseField) => void;
  onRenameField: (field: WorkspaceDatabaseField, name: string, schemaRevision: number) => void;
  onRemoveField: (field: WorkspaceDatabaseField) => void;
  onSort: (field: WorkspaceDatabaseField, direction: 'asc' | 'desc') => void;
};

type ColumnActions = Pick<TableProps, 'canEditSchema' | 'readOnly' | 'schemaRevision' | 'onAddField' | 'onChangeField'
  | 'onMoveField' | 'onConfigureField' | 'onRenameField' | 'onRemoveField' | 'onSort' | 'onEditOptions'>;

function ColumnHeader({ field, index, length, canEditSchema, readOnly, schemaRevision, onAddField, onChangeField,
  onMoveField, onConfigureField, onRenameField, onRemoveField, onSort, onEditOptions }: ColumnActions & {
  field: WorkspaceDatabaseField; index: number; length: number;
}) {
  const [renameRevision, setRenameRevision] = useState<number>();
  const [picker, setPicker] = useState<{ kind: 'before' | 'after' | 'change'; revision: number }>();
  const afterMenu = useRef<() => void>(null);
  const editable = canEditSchema && !readOnly;
  const selectPicker = (kind: NonNullable<typeof picker>['kind']) => {
    afterMenu.current = () => setPicker({ kind, revision: schemaRevision });
  };
  return (
    <th scope="col" className="min-w-44 max-w-80 border-b border-r px-1.5 py-1 font-medium">
      <Popover open={!!picker} onOpenChange={(open) => { if (!open) setPicker(undefined); }}>
        <PopoverAnchor asChild>
          <div>
            {renameRevision !== undefined ? <InlineDatabaseName name={field.name} label="Column name"
              onSave={(name) => onRenameField(field, name, renameRevision)} onClose={() => setRenameRevision(undefined)} />
              : <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="sm" className="h-7 w-full justify-start gap-2 px-1.5 text-left"
                    onDoubleClick={() => { if (editable) setRenameRevision(schemaRevision); }}
                    title={databaseColumnLabel(field)} aria-label={`${field.name} column actions`}>
                    <span className="text-muted-foreground"><DatabaseColumnIcon type={field.type} entityType={field.entityType} /></span>
                    <span className="max-w-56 truncate">{field.name}</span>
                    <ChevronDown className="ml-auto size-3 shrink-0 text-muted-foreground" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" onCloseAutoFocus={(event) => {
                  const action = afterMenu.current;
                  afterMenu.current = null;
                  if (action) {
                    event.preventDefault();
                    action();
                  }
                }}>
                  {!readOnly && <>
                    <DropdownMenuItem disabled={!editable} onSelect={() => { afterMenu.current = () => setRenameRevision(schemaRevision); }}><Pencil className="size-4" /> Rename column</DropdownMenuItem>
                    <DropdownMenuItem disabled={!editable || field.usedByFormula || field.type === 'formula' || (field.type === 'text' && field.hasValues)}
                      onSelect={() => selectPicker('change')}><Settings2 className="size-4" /> Change type</DropdownMenuItem>
                    {(field.type === 'select' || field.type === 'multiselect') && <DropdownMenuItem disabled={!editable}
                      onSelect={() => { afterMenu.current = () => onEditOptions(field, schemaRevision); }}>
                      <List className="size-4" /> Edit options</DropdownMenuItem>}
                    {field.type === 'formula' && <DropdownMenuItem disabled={!editable} onSelect={() => onConfigureField(field)}>
                      <Settings2 className="size-4" /> Configure formula</DropdownMenuItem>}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled={!editable} onSelect={() => selectPicker('before')}><Plus className="size-4" /> Insert left</DropdownMenuItem>
                    <DropdownMenuItem disabled={!editable} onSelect={() => selectPicker('after')}><Plus className="size-4" /> Insert right</DropdownMenuItem>
                    <DropdownMenuItem disabled={!editable || index === 0} onSelect={() => onMoveField(field, 'left')}><ArrowLeft className="size-4" /> Move left</DropdownMenuItem>
                    <DropdownMenuItem disabled={!editable || index + 1 === length} onSelect={() => onMoveField(field, 'right')}><ArrowRight className="size-4" /> Move right</DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>}
                  <DropdownMenuItem onSelect={() => onSort(field, 'asc')}><ArrowUp className="size-4" /> Sort ascending</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onSort(field, 'desc')}><ArrowDown className="size-4" /> Sort descending</DropdownMenuItem>
                  {!readOnly && <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled={!editable} className="text-destructive focus:text-destructive" onSelect={() => onRemoveField(field)}>
                      <Trash2 className="size-4" /> Delete column</DropdownMenuItem>
                  </>}
                </DropdownMenuContent>
              </DropdownMenu>}
          </div>
        </PopoverAnchor>
        {picker && <PopoverContent align="start" className="w-64 p-0">
          <DatabaseColumnPicker changing={picker.kind === 'change' ? field : undefined} onSelect={(settings, label) => {
            if (!editable) return;
            if (picker.kind === 'change') onChangeField(field, settings, picker.revision);
            if (picker.kind === 'before' || picker.kind === 'after') {
              onAddField(settings, label, { fieldId: field.id, side: picker.kind }, picker.revision);
            }
            setPicker(undefined);
          }} />
        </PopoverContent>}
      </Popover>
    </th>
  );
}

function AddColumn({ disabled, schemaRevision, onAdd }: { disabled: boolean; schemaRevision: number; onAdd: TableProps['onAddField'] }) {
  const [revision, setRevision] = useState<number>();
  return (
    <Popover open={revision !== undefined} onOpenChange={(open) => setRevision(open ? schemaRevision : undefined)}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="h-7 gap-1.5 text-muted-foreground" disabled={disabled}>
          <Plus className="size-3.5" /> Add column
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <DatabaseColumnPicker onSelect={(settings, label) => {
          if (revision === undefined || disabled) return;
          onAdd(settings, label, null, revision);
          setRevision(undefined);
        }} />
      </PopoverContent>
    </Popover>
  );
}

function RecordCell({ children, editable, canChangeRow, onOpen, onDuplicate, onDelete }: {
  children: ReactNode;
  editable: boolean;
  canChangeRow: boolean;
  onOpen: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const cell = useRef<HTMLTableCellElement>(null);
  const [position, setPosition] = useState<{ x: number; y: number }>();

  function edit() {
    requestAnimationFrame(() => {
      const control = cell.current?.querySelector<HTMLElement>('[data-database-edit-cell]');
      if (control?.role === 'checkbox') control.focus();
      else control?.click();
    });
  }

  return (
    <td ref={cell} className="relative max-w-80 border-b border-r px-0.5 py-0.5"
      onContextMenu={(event) => {
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        setPosition({ x: event.clientX || rect.left, y: event.clientY || rect.bottom });
      }}>
      {children}
      {position && <DropdownMenu open onOpenChange={(open) => { if (!open) setPosition(undefined); }}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none fixed size-px" style={{ left: position.x, top: position.y }} />
        </DropdownMenuTrigger>
        <DropdownMenuContent onCloseAutoFocus={(event) => event.preventDefault()} align="start">
          <DropdownMenuItem disabled={!editable} onSelect={edit}><Pencil className="size-4" /> Edit cell</DropdownMenuItem>
          <DropdownMenuItem onSelect={onOpen}><Maximize2 className="size-4" /> Open row</DropdownMenuItem>
          <DropdownMenuItem disabled={!canChangeRow} onSelect={onDuplicate}><Copy className="size-4" /> Duplicate row</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!canChangeRow} onSelect={onDelete} className="text-destructive focus:text-destructive">
            <Trash2 className="size-4" /> Delete row
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>}
    </td>
  );
}

export function DatabaseRecordsTable({
  fields, records, pageOffset, groupField, visibleColumnIds, edits, busy, onOpen, onDuplicate, onDeleteRecord,
  onCreateOption, ...columnActions
}: TableProps) {
  const { readOnly, canEditSchema, schemaRevision, onAddField } = columnActions;
  const visible = visibleColumnIds ? fields.filter(({ id }) => visibleColumnIds.includes(id)) : fields;
  const groups = new Map<string, { record: WorkspaceDatabaseRecord; number: number }[]>();
  records.forEach((record, index) => {
    const label = groupField ? formatDatabaseValue(record.cells[groupField.id]?.value) : '';
    const group = groups.get(label) ?? [];
    group.push({ record, number: pageOffset + index + 1 });
    groups.set(label, group);
  });
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-auto">
      <table className="w-full table-auto border-separate border-spacing-0 text-left text-sm">
        <thead className="sticky top-0 z-10 bg-muted">
          <tr>
            <th scope="col" className="sticky left-0 z-10 w-16 border-b border-r bg-muted px-3 py-2 text-center text-xs font-medium text-muted-foreground" aria-label="Record number">#</th>
            {visible.map((field) => <ColumnHeader key={field.id} field={field} index={fields.indexOf(field)} length={fields.length} {...columnActions} />)}
            <th scope="col" className="w-full min-w-28 border-b px-1.5 py-1 font-medium">
              {!readOnly && <AddColumn disabled={!canEditSchema} schemaRevision={schemaRevision} onAdd={onAddField} />}
            </th>
          </tr>
        </thead>
        {[...groups].map(([group, rows]) => (
            <tbody key={group}>
              {groupField && <tr><th scope="rowgroup" colSpan={visible.length + 2}
                className="border-b bg-muted/50 px-3 py-1.5 text-xs font-semibold">{group || 'Unassigned'}</th></tr>}
              {rows.map(({ record, number }) => {
                const open = () => onOpen(record.id, number);
                const canChangeRow = !readOnly && !busy && edits.canEdit && !Object.values(edits.writes).some((write) => write.recordId === record.id);
                return (
                  <tr key={record.id} className="group hover:bg-muted/20">
                    <th scope="row" className="group/row-number sticky left-0 z-[2] min-w-16 border-b border-r bg-background px-1 py-0.5 text-center font-normal text-muted-foreground group-hover:bg-muted">
                      <Button type="button" variant="ghost" size="sm" className="relative h-7 w-full px-4 text-xs tabular-nums" aria-label={`Open record ${number}`} onClick={open}>
                        {number}
                        <Maximize2 className="absolute right-1 size-3 opacity-0 group-hover/row-number:opacity-100 group-focus-within/row-number:opacity-100 [@media(hover:none)]:opacity-100" />
                      </Button>
                    </th>
                    {visible.map((field) => (
                      <RecordCell key={field.id} editable={!readOnly && edits.canEdit && field.type !== 'formula'}
                        canChangeRow={canChangeRow} onOpen={open} onDuplicate={() => onDuplicate(record)} onDelete={() => onDeleteRecord(record)}>
                        <DatabaseCellEditor recordId={record.id} field={field} cell={record.cells[field.id]} edits={edits} readOnly={readOnly} rowLabel={`record ${number}`}
                          schemaRevision={schemaRevision} onCreateOption={canEditSchema ? onCreateOption : undefined} />
                      </RecordCell>
                    ))}
                    <td className="border-b" />
                  </tr>
                );
              })}
            </tbody>
          ))}
      </table>
      {!records.length && <p className="px-4 py-8 text-sm text-muted-foreground">No matching records.</p>}
    </div>
  );
}
