'use client';

import { useRef, useState } from 'react';
import { AlertCircle, Pencil } from 'lucide-react';
import { Checkbox, Input, Popover, PopoverContent, PopoverTrigger, SmartDatePickerPopover } from '@altitutor/ui';
import { cn } from '@/shared/utils';
import type { CreateDatabaseSelectOption, DatabaseCellValue, WorkspaceDatabaseCell, WorkspaceDatabaseField } from '../contract';
import { databaseCellWriteKey, type DatabaseCellWrites } from '../hooks/useDatabaseCellWrites';
import { DatabaseReferenceChips, DatabaseReferenceInput, isDatabaseReferenceField } from './DatabaseReferenceInput';
import { DatabaseOptionPill, DatabaseSelectPicker, databaseSelectedOptions } from './DatabaseSelectOptions';

export function formatDatabaseValue(value: DatabaseCellValue | undefined) {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map((item) => typeof item === 'string' ? item : item.label).join(', ');
  if (typeof value === 'object') return value.label;
  return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value);
}

function TextCellEditor({ field, rawDraft, label, onDraft, onSubmit, onCancel }: {
  field: WorkspaceDatabaseField;
  rawDraft: string;
  label: string;
  onDraft: (value: string) => void;
  onSubmit: (value: DatabaseCellValue, focusCell: boolean) => void;
  onCancel: () => void;
}) {
  const [raw, setRaw] = useState(rawDraft);
  const finished = useRef(false);
  const [error, setError] = useState('');

  function submit(text: string, focusCell: boolean) {
    if (finished.current) return;
    let next: DatabaseCellValue = text === '' ? null : text;
    if (field.type === 'number' && next !== null) {
      if (!text.trim() || !Number.isFinite(Number(text))) {
        setError('Enter a valid number.');
        return;
      }
      next = Number(text);
    }
    if (field.type === 'url' && next !== null) {
      const url = text.trim();
      if (!/^https?:\/\/[^\s]+$/i.test(url)) {
        setError('Enter an HTTP or HTTPS link.');
        return;
      }
      next = url;
    }
    finished.current = true;
    onSubmit(next, focusCell);
  }

  return (
    <div className="relative min-w-0">
      <Input
        type="text"
        inputMode={field.type === 'number' ? 'decimal' : field.type === 'url' ? 'url' : undefined}
        className="h-8 rounded ring-1 ring-primary focus-visible:ring-1"
        aria-label={label}
        aria-invalid={!!error}
        autoFocus
        maxLength={field.type === 'url' ? 2048 : 8000}
        value={raw}
        onChange={(event) => { setRaw(event.target.value); onDraft(event.target.value); setError(''); }}
        onBlur={(event) => submit(event.currentTarget.value, false)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit(event.currentTarget.value, true);
          } else if (event.key === 'Escape') {
            event.stopPropagation();
            finished.current = true;
            onCancel();
          }
        }}
      />
      {error && <p role="alert" className="absolute z-20 mt-1 whitespace-nowrap rounded border bg-popover p-1.5 text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function DatabaseCellEditor({ recordId, field, cell, edits, readOnly, rowLabel, schemaRevision, onCreateOption }: {
  recordId: string;
  field: WorkspaceDatabaseField;
  cell?: WorkspaceDatabaseCell;
  edits: DatabaseCellWrites;
  readOnly: boolean;
  rowLabel?: string;
  schemaRevision?: number;
  onCreateOption?: (operation: CreateDatabaseSelectOption) => void;
}) {
  const [editing, setEditing] = useState<{ expectedRevision: number; initial: DatabaseCellValue; raw: string; schemaRevision?: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const write = edits.writes[databaseCellWriteKey(recordId, field.id)];
  const value = write?.state === 'draft' ? write.raw : write ? write.value : cell?.value ?? null;
  const blocked = !!write && write.state !== 'draft';
  const locked = readOnly || !edits.canEdit || field.type === 'formula';
  const label = rowLabel ? `${field.name}, ${rowLabel}` : field.name;
  const selectField = field.type === 'select' || field.type === 'multiselect';
  const selectedOptions = selectField ? databaseSelectedOptions(value) : [];
  const displayed = (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        {selectedOptions.length
          ? selectedOptions.map((option) => <DatabaseOptionPill key={option} option={option} color={field.optionColors?.[option]} />)
          : <span className="truncate" title={formatDatabaseValue(value)}>{formatDatabaseValue(value) || <span className="text-muted-foreground">—</span>}</span>}
      </span>
      {write && write.state !== 'saving' && <AlertCircle className="ml-auto size-3.5 shrink-0 text-destructive" aria-label="Edit needs attention" />}
    </>
  );
  const className = cn(
    'flex h-8 w-full min-w-0 items-center gap-1 rounded px-2 text-left text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary',
    !locked && 'hover:bg-muted/70',
    write?.state === 'saving' && 'text-muted-foreground',
  );

  function start() {
    if (locked || blocked) return;
    if (write?.state === 'draft') {
      setEditing({ expectedRevision: write.expectedRevision, initial: write.initial, raw: write.raw, schemaRevision });
      return;
    }
    const initial = cell?.value ?? null;
    setEditing({ expectedRevision: cell?.revision ?? 0, initial, raw: formatDatabaseValue(initial), schemaRevision });
  }

  function save(next: DatabaseCellValue, focusCell = false) {
    if (editing && JSON.stringify(next) !== JSON.stringify(editing.initial)) edits.edit(recordId, field.id, next, editing.expectedRevision);
    else if (write?.state === 'draft') edits.dismiss(write);
    setEditing(null);
    if (focusCell) requestAnimationFrame(() => button.current?.focus());
  }

  if (field.type === 'checkbox') {
    return (
      <div className={className}>
        <Checkbox checked={value === true} aria-label={label} disabled={locked || blocked} data-database-edit-cell
          onCheckedChange={(checked) => edits.edit(recordId, field.id, checked === true, cell?.revision ?? 0)} />
        {write && write.state !== 'saving' && <AlertCircle className="size-3.5 text-destructive" aria-label="Edit needs attention" />}
      </div>
    );
  }

  if (isDatabaseReferenceField(field)) {
    return editing ? (
      <DatabaseReferenceInput field={{ ...field, name: label }} value={editing.initial} onChange={(next) => save(next, true)}
        autoFocus onCancel={() => { setEditing(null); requestAnimationFrame(() => button.current?.focus()); }} confirmMultiple />
    ) : (
      <div className="group/reference flex min-h-8 min-w-0 flex-wrap items-center gap-1 px-1.5 py-1">
        {value !== null && <DatabaseReferenceChips field={field} value={value} />}
        {value === null && <span className="text-sm text-muted-foreground">—</span>}
        {!locked && <button type="button" ref={button} aria-label={`Edit ${label}`} disabled={blocked} data-database-edit-cell
          className="rounded p-1 text-muted-foreground opacity-0 hover:bg-muted focus-visible:opacity-100 focus-visible:outline focus-visible:outline-ring group-hover/reference:opacity-100 [@media(hover:none)]:opacity-100"
          onClick={start}><Pencil className="size-3.5" /></button>}
        {write && write.state !== 'saving' && <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-label="Edit needs attention" />}
      </div>
    );
  }

  if (locked) return <div className={className}>{displayed}</div>;

  if (field.type === 'date') {
    return (
      <SmartDatePickerPopover name={label} disabled={blocked} value={typeof value === 'string' ? value : null}
        onBlur={() => setEditing(null)} onChange={(next) => save(next?.split('T')[0] ?? null)}>
        <button type="button" aria-label={`Edit ${label}`} className={className} disabled={blocked} onClick={start} data-database-edit-cell>{displayed}</button>
      </SmartDatePickerPopover>
    );
  }

  if (selectField) {
    const revision = editing?.schemaRevision;
    return (
      <Popover open={!!editing} onOpenChange={(open) => { if (open) start(); else setEditing(null); }}>
        <PopoverTrigger asChild>
          <button type="button" ref={button} aria-label={`Edit ${label}`} className={className} disabled={blocked} data-database-edit-cell>{displayed}</button>
        </PopoverTrigger>
        {editing && <PopoverContent side="bottom" align="start" className="w-72 max-w-[calc(100vw-2rem)] p-0">
          <DatabaseSelectPicker field={field} initial={editing.initial} onSave={(next) => save(next, true)}
            onCreate={onCreateOption && revision !== undefined ? (option, next, color) => {
              onCreateOption({ type: 'create-select-option', id: field.id, recordId, option, color, value: next,
                expectedRevision: editing.expectedRevision, expectedSchemaRevision: revision });
              setEditing(null);
              requestAnimationFrame(() => button.current?.focus());
            } : undefined} />
        </PopoverContent>}
      </Popover>
    );
  }

  if (editing) {
    return (
      <TextCellEditor field={field} rawDraft={editing.raw} label={label} onSubmit={save}
        onDraft={(raw) => edits.draft(recordId, field.id, raw, editing.initial, editing.expectedRevision)}
        onCancel={() => {
          if (write?.state === 'draft') edits.dismiss(write);
          setEditing(null);
          requestAnimationFrame(() => button.current?.focus());
        }} />
    );
  }

  return <button type="button" ref={button} aria-label={`Edit ${label}`} className={className} aria-disabled={blocked} onClick={start} data-database-edit-cell>{displayed}</button>;
}
