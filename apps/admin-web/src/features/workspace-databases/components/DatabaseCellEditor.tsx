'use client';

import { useRef, useState } from 'react';
import { AlertCircle, Check, Link as LinkIcon } from 'lucide-react';
import { Input, Popover, PopoverContent, PopoverTrigger, SearchableSelect } from '@altitutor/ui';
import { cn } from '@/shared/utils';
import type { DatabaseCellValue, WorkspaceDatabaseCell, WorkspaceDatabaseField } from '../contract';
import { databaseCellWriteKey, type DatabaseCellWrites } from '../hooks/useDatabaseCellWrites';
import { DatabaseFieldInput } from './DatabaseFieldInput';

export function formatDatabaseValue(value: DatabaseCellValue | undefined) {
  if (value == null) return '';
  return typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value);
}

function TextCellEditor({ field, value, label, onSubmit, onCancel }: {
  field: WorkspaceDatabaseField;
  value: DatabaseCellValue;
  label: string;
  onSubmit: (value: DatabaseCellValue, focusCell: boolean) => void;
  onCancel: () => void;
}) {
  const [raw, setRaw] = useState(value == null ? '' : String(value));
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
        type={field.type === 'date' ? 'date' : 'text'}
        inputMode={field.type === 'number' ? 'decimal' : field.type === 'url' ? 'url' : undefined}
        className="h-8 rounded ring-1 ring-primary focus-visible:ring-1"
        aria-label={label}
        aria-invalid={!!error}
        autoFocus
        maxLength={field.type === 'url' ? 2048 : 8000}
        value={raw}
        onChange={(event) => { setRaw(event.target.value); setError(''); }}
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

export function DatabaseCellEditor({ recordId, field, cell, edits, readOnly, rowLabel }: {
  recordId: string;
  field: WorkspaceDatabaseField;
  cell?: WorkspaceDatabaseCell;
  edits: DatabaseCellWrites;
  readOnly: boolean;
  rowLabel?: string;
}) {
  const [editing, setEditing] = useState<{ expectedRevision: number; initial: DatabaseCellValue } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const write = edits.writes[databaseCellWriteKey(recordId, field.id)];
  const value = write ? write.value : cell?.value ?? null;
  const label = rowLabel ? `${field.name}, ${rowLabel}` : field.name;
  const badge = field.type === 'select' && typeof value === 'string' && value;
  const linked = field.type === 'file' && typeof value === 'string' && value;
  const displayed = (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        {badge ? <span className="truncate rounded-sm bg-accent px-1.5 text-xs font-medium text-accent-foreground">{badge}</span>
          : linked ? <><LinkIcon className="size-3 shrink-0" /> Linked file</>
          : value === true && field.type === 'checkbox' ? <Check className="size-4 text-primary" aria-label="Yes" />
          : <span className="truncate" title={formatDatabaseValue(value)}>{formatDatabaseValue(value) || <span className="text-muted-foreground">—</span>}</span>}
      </span>
      {write && write.state !== 'saving' && <AlertCircle className="ml-auto size-3.5 shrink-0 text-destructive" aria-label="Edit needs attention" />}
    </>
  );
  const className = cn(
    'flex h-8 w-full min-w-0 items-center gap-1 rounded px-2 text-left text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary',
    !readOnly && 'hover:bg-muted/70',
    write?.state === 'saving' && 'text-muted-foreground',
  );

  function start() {
    if (readOnly || write) return;
    setEditing({ expectedRevision: cell?.revision ?? 0, initial: cell?.value ?? null });
  }

  function save(next: DatabaseCellValue, focusCell = false) {
    if (editing && next !== editing.initial) edits.edit(recordId, field.id, next, editing.expectedRevision);
    setEditing(null);
    if (focusCell) requestAnimationFrame(() => button.current?.focus());
  }

  if (readOnly) return <div className={className}>{displayed}</div>;

  if (field.type === 'file') {
    return (
      <Popover open={!!editing} onOpenChange={(open) => { if (open) start(); else setEditing(null); }}>
        <PopoverTrigger asChild>
          <button type="button" aria-label={`Edit ${label}`} className={className} disabled={!!write}>{displayed}</button>
        </PopoverTrigger>
        <PopoverContent side="bottom" align="start" className="w-72">
          <DatabaseFieldInput field={field} value={editing?.initial ?? value} onChange={save} />
        </PopoverContent>
      </Popover>
    );
  }

  if (editing && (field.type === 'checkbox' || field.type === 'select')) {
    const options = field.type === 'checkbox'
      ? [{ id: 'true', label: 'Yes', value: true }, { id: 'false', label: 'No', value: false }]
      : field.options.map((option) => ({ id: option, label: option, value: option }));
    return (
      <SearchableSelect
        items={options}
        value={options.find((option) => option.value === editing.initial) ?? null}
        getItemId={(option) => option.id}
        getItemLabel={(option) => option.label}
        onValueChange={(option) => save(option?.value ?? null, true)}
        onOpenChange={(open) => { if (!open) setEditing(null); }}
        ariaLabel={label}
        placeholder="Empty"
        allowClear
        clearLabel="Clear value"
        fullWidth
        open
      />
    );
  }

  if (editing) {
    return (
      <TextCellEditor field={field} value={editing.initial} label={label} onSubmit={save}
        onCancel={() => { setEditing(null); requestAnimationFrame(() => button.current?.focus()); }} />
    );
  }

  return <button type="button" ref={button} aria-label={`Edit ${label}`} className={className} aria-disabled={!!write} onClick={start}>{displayed}</button>;
}
