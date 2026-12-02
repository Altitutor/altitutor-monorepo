'use client';

import { useState, type ReactNode } from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, SearchableSelect, Textarea } from '@altitutor/ui';
import { useFolders } from '@/features/notes/api/queries';
import { databaseFieldTypes, type DatabaseFieldType, type WorkspaceDatabaseField, type WorkspaceDatabaseRecord } from '../contract';
import type { DatabaseCellWrites } from '../hooks/useDatabaseCellWrites';
import { DatabaseCellEditor, formatDatabaseValue } from './DatabaseCellEditor';
import { databaseFieldLabels } from './DatabaseRecordsTable';
import { DatabaseWriteNotices } from './DatabaseWriteNotices';

export function DatabaseDialog({ title, description, children, onClose, busy = false, error }: {
  title: string;
  description: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  error?: string;
}) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function NameDatabaseItemDialog({ title, description, label, initialName, onSave, onClose, busy, error }: {
  title: string;
  description: string;
  label: string;
  initialName: string;
  onSave: (name: string) => void;
  onClose: () => void;
  busy: boolean;
  error?: string;
}) {
  const [name, setName] = useState(initialName);
  return (
    <DatabaseDialog title={title} description={description} onClose={onClose} busy={busy} error={error}>
      <form className="grid gap-4" onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() && !busy) onSave(name.trim());
      }}>
        <div className="grid gap-1.5">
          <Label htmlFor="database-item-name">{label}</Label>
          <Input id="database-item-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={160} autoFocus disabled={busy} />
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={!name.trim() || busy} type="submit">Save</Button>
        </DialogFooter>
      </form>
    </DatabaseDialog>
  );
}

export function AddDatabaseColumnDialog({ onAdd, onClose, busy, error }: {
  onAdd: (name: string, type: DatabaseFieldType, options: string[]) => void;
  onClose: () => void;
  busy: boolean;
  error?: string;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<DatabaseFieldType>('text');
  const [rawOptions, setRawOptions] = useState('');
  const options = type === 'select' ? rawOptions.split('\n').map((option) => option.trim()).filter(Boolean) : [];
  const invalidOptions = type === 'select' && (!options.length || options.length > 100
    || new Set(options).size !== options.length || options.some((option) => option.length > 100));
  return (
    <DatabaseDialog title="Add column" description="Choose the type of value this column accepts." onClose={onClose} busy={busy} error={error}>
      <form className="grid gap-4" onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() && !invalidOptions && !busy) onAdd(name.trim(), type, options);
      }}>
        <div className="grid gap-1.5">
          <Label htmlFor="database-column-name">Column name</Label>
          <Input id="database-column-name" autoFocus maxLength={160} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label>Column type</Label>
          <SearchableSelect items={[...databaseFieldTypes]} value={type} getItemId={(item) => item} getItemLabel={(item) => databaseFieldLabels[item]}
            ariaLabel="Column type" fullWidth disabled={busy} onValueChange={(next) => { if (next) setType(next); }} />
        </div>
        {type === 'select' && <div className="grid gap-1.5">
          <Label htmlFor="database-select-options">Options, one per line</Label>
          <Textarea id="database-select-options" rows={4} value={rawOptions} onChange={(event) => setRawOptions(event.target.value)} disabled={busy} maxLength={10_100} />
          {rawOptions.trim() && invalidOptions && <p className="text-xs text-destructive">Enter up to 100 unique options, each 100 characters or fewer.</p>}
        </div>}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={!name.trim() || invalidOptions || busy} type="submit">Add column</Button>
        </DialogFooter>
      </form>
    </DatabaseDialog>
  );
}

export function MoveDatabaseDialog({ folderId, onMove, onClose, busy, error }: {
  folderId: string | null;
  onMove: (folderId: string | null) => void;
  onClose: () => void;
  busy: boolean;
  error?: string;
}) {
  const folders = useFolders();
  const [destination, setDestination] = useState(folderId);
  const items = folders.data ?? [];
  return (
    <DatabaseDialog title="Move database" description="Choose its location in Files." onClose={onClose} busy={busy} error={error}>
      <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); if (!busy && destination !== folderId) onMove(destination); }}>
        <SearchableSelect items={items} value={items.find((item) => item.id === destination) ?? null} getItemId={(item) => item.id}
          getItemLabel={(item) => item.name} ariaLabel="Destination folder" placeholder="Files root" allowClear clearLabel="Files root"
          disabled={busy || folders.isError} loading={folders.isPending} fullWidth onValueChange={(item) => setDestination(item?.id ?? null)} />
        {folders.isError && <p role="alert" className="text-sm text-destructive">Could not load folders.</p>}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={busy || destination === folderId} type="submit">Move</Button>
        </DialogFooter>
      </form>
    </DatabaseDialog>
  );
}

export function ConfirmDatabaseActionDialog({ title, description, action, onConfirm, onClose, busy, error }: {
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  onClose: () => void;
  busy: boolean;
  error?: string;
}) {
  return (
    <DatabaseDialog title={title} description={description} onClose={onClose} busy={busy} error={error}>
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="button" variant="destructive" onClick={onConfirm} disabled={busy}>{action}</Button>
      </DialogFooter>
    </DatabaseDialog>
  );
}

export function DatabaseRecordDialog({ number, record, fields, edits, loading, hasError, readOnly, busy, error, onRecordAction, onClose }: {
  number?: number;
  record?: WorkspaceDatabaseRecord;
  fields: WorkspaceDatabaseField[];
  edits: DatabaseCellWrites;
  loading: boolean;
  hasError: boolean;
  readOnly: boolean;
  busy: boolean;
  error?: string;
  onRecordAction: (record: WorkspaceDatabaseRecord) => void;
  onClose: () => void;
}) {
  const title = number ? `Record ${number}` : 'Record';
  const firstField = fields[0];
  const name = firstField && firstField.type === 'text' ? formatDatabaseValue(record?.cells[firstField.id]?.value).slice(0, 120) : '';
  const unresolved = record && Object.values(edits.writes).some((write) => write.recordId === record.id);
  return (
    <DatabaseDialog title={title} description={name || 'Record details'} onClose={onClose} busy={busy} error={error}>
      {loading && <p role="status" className="text-sm text-muted-foreground">Loading record…</p>}
      {!loading && !record && <p role="alert" className="text-sm text-muted-foreground">{hasError ? 'Could not open this record.' : 'This record is unavailable.'}</p>}
      {record && (
        <div className="grid gap-3">
          <DatabaseWriteNotices fields={fields} edits={edits} recordId={record.id} />
          {fields.map((field) => (
            <div key={field.id} className="grid grid-cols-[minmax(6rem,1fr)_minmax(0,2fr)] items-center gap-2 rounded border px-2 py-1">
              <span className="min-w-0 break-words text-sm font-medium">{field.name}</span>
              <DatabaseCellEditor recordId={record.id} field={field} cell={record.cells[field.id]} edits={edits}
                readOnly={readOnly || !!record.deletedAt} />
            </div>
          ))}
          {!fields.length && <p className="text-sm text-muted-foreground">Add a column to enter a value.</p>}
        </div>
      )}
      <DialogFooter>
        {record && !readOnly && <Button type="button" variant={record.deletedAt ? 'outline' : 'destructive'}
          disabled={busy || !!unresolved} onClick={() => onRecordAction(record)}>
          {record.deletedAt ? 'Restore record' : 'Move record to trash'}
        </Button>}
        <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Done</Button>
      </DialogFooter>
    </DatabaseDialog>
  );
}
