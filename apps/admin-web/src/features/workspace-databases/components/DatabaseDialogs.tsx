'use client';

import { useState, type ReactNode } from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, SearchableSelect, Textarea } from '@altitutor/ui';
import { useFolders } from '@/features/notes/api/queries';
import { databaseFieldTypes, databaseFormula, type DatabaseFieldType, type DatabaseFormula, type DatabaseViewLayout, type WorkspaceDatabaseField, type WorkspaceDatabaseRecord } from '../contract';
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

const operationLabels = { add: 'Add (+)', subtract: 'Subtract (−)', multiply: 'Multiply (×)', divide: 'Divide (÷)' } as const;
const defaultFormula: DatabaseFormula = { operator: 'add', left: { kind: 'constant', value: 0 }, right: { kind: 'constant', value: 0 } };

function FormulaOptions({ formula, fields, onChange, disabled }: {
  formula: DatabaseFormula;
  fields: WorkspaceDatabaseField[];
  onChange: (value: DatabaseFormula) => void;
  disabled: boolean;
}) {
  const choices = [{ id: 'constant', name: 'Constant' }, ...fields.filter((field) => field.type === 'number')];
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <Label>Operation</Label>
        <SearchableSelect items={[...databaseFormula.shape.operator.options]} value={formula.operator}
          getItemId={(item) => item} getItemLabel={(item) => operationLabels[item]}
          ariaLabel="Operation" disabled={disabled} fullWidth onValueChange={(operator) => { if (operator) onChange({ ...formula, operator }); }} />
      </div>
      {(['left', 'right'] as const).map((side) => {
        const operand = formula[side];
        const label = side === 'left' ? 'Left operand' : 'Right operand';
        return <div key={side} className="grid gap-1.5">
          <Label>{label}</Label>
          <SearchableSelect items={choices} value={choices.find((choice) => choice.id === (operand.kind === 'field' ? operand.fieldId : operand.kind)) ?? null}
            ariaLabel={label} placeholder="Choose a number column or constant" disabled={disabled} fullWidth
            getItemId={(item) => item.id} getItemLabel={(item) => item.name}
            onValueChange={(choice) => {
              if (!choice) return;
              const next = choice.id === 'constant' ? { kind: 'constant' as const, value: 0 } : { kind: 'field' as const, fieldId: choice.id };
              onChange({ ...formula, [side]: next });
            }} />
          {operand.kind === 'constant' && <Input type="number" step="any" aria-label={`${label} constant`}
            disabled={disabled} value={Number.isNaN(operand.value) ? '' : operand.value} onChange={(event) => onChange({
              ...formula, [side]: { kind: 'constant', value: event.target.valueAsNumber },
            })} />}
        </div>;
      })}
    </div>
  );
}

function isValidFormula(formula: DatabaseFormula, fields: WorkspaceDatabaseField[]) {
  return databaseFormula.safeParse(formula).success && [formula.left, formula.right].every((operand) =>
    operand.kind === 'constant' || fields.some((field) => field.id === operand.fieldId && field.type === 'number'));
}

export function ConfigureFormulaDialog({ field, fields, onSave, onClose, busy, error }: {
  field: WorkspaceDatabaseField;
  fields: WorkspaceDatabaseField[];
  onSave: (formula: DatabaseFormula) => void;
  onClose: () => void;
  busy: boolean;
  error?: string;
}) {
  const [formula, setFormula] = useState(field.formula ?? defaultFormula);
  const saveable = !busy && isValidFormula(formula, fields);
  return (
    <DatabaseDialog title="Configure formula" description={field.name} onClose={onClose} busy={busy} error={error}>
      <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); if (saveable) onSave(formula); }}>
        <FormulaOptions formula={formula} fields={fields} onChange={setFormula} disabled={busy} />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={!saveable}>Save</Button>
        </DialogFooter>
      </form>
    </DatabaseDialog>
  );
}

export function AddDatabaseColumnDialog({ fields, onAdd, onClose, busy, error }: {
  fields: WorkspaceDatabaseField[];
  onAdd: (name: string, column: { type: Exclude<DatabaseFieldType, 'formula'>; options: string[] } | { type: 'formula'; formula: DatabaseFormula }) => void;
  onClose: () => void;
  busy: boolean;
  error?: string;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<DatabaseFieldType>('text');
  const [rawOptions, setRawOptions] = useState('');
  const [formula, setFormula] = useState(defaultFormula);
  const options = type === 'select' ? rawOptions.split('\n').map((option) => option.trim()).filter(Boolean) : [];
  const invalidOptions = type === 'select' && (!options.length || options.length > 100
    || new Set(options).size !== options.length || options.some((option) => option.length > 100));
  const saveable = !!name.trim() && !invalidOptions && !busy && (type !== 'formula' || isValidFormula(formula, fields));
  return (
    <DatabaseDialog title="Add column" description="Choose the type of value this column accepts." onClose={onClose} busy={busy} error={error}>
      <form className="grid gap-4" onSubmit={(event) => {
        event.preventDefault();
        if (saveable) onAdd(name.trim(), type === 'formula' ? { type, formula } : { type, options });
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
        {type === 'formula' && <FormulaOptions formula={formula} fields={fields} disabled={busy} onChange={setFormula} />}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={!saveable} type="submit">Add column</Button>
        </DialogFooter>
      </form>
    </DatabaseDialog>
  );
}

const layoutLabels = { table: 'Table', board: 'Board', timeline: 'Timeline' } as const;
const layoutChoices = ['table', 'board', 'timeline'] as const;

export function ConfigureDatabaseViewDialog({ creating, initialLayout, fields, onSubmit, onClose, busy, error }: {
  creating: boolean;
  initialLayout?: DatabaseViewLayout;
  fields: WorkspaceDatabaseField[];
  onSubmit: (layout: DatabaseViewLayout, name: string) => void;
  onClose: () => void;
  busy: boolean;
  error?: string;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState(initialLayout?.type ?? 'table');
  const [fieldId, setFieldId] = useState(initialLayout && initialLayout.type !== 'table' ? initialLayout.fieldId : null);
  const candidates = fields.filter((field) => field.type === (type === 'board' ? 'select' : 'date'));
  const field = candidates.find((candidate) => candidate.id === fieldId);
  const layout = type === 'table' ? { type } as const : field ? { type, fieldId: field.id } : null;
  return (
    <DatabaseDialog title={creating ? 'Add view' : 'Configure view'} description="Choose how to display these records." onClose={onClose} busy={busy} error={error}>
      <form className="grid gap-4" onSubmit={(event) => {
        event.preventDefault();
        if (layout && (!creating || name.trim()) && !busy) onSubmit(layout, name.trim());
      }}>
        {creating && <div className="grid gap-1.5">
          <Label htmlFor="database-view-name">View name</Label>
          <Input id="database-view-name" value={name} onChange={(event) => setName(event.target.value)} autoFocus disabled={busy} maxLength={160} />
        </div>}
        <div className="grid gap-1.5">
          <Label>Layout</Label>
          <SearchableSelect items={[...layoutChoices]} value={type} getItemId={(item) => item} getItemLabel={(item) => layoutLabels[item]}
            ariaLabel="View layout" fullWidth disabled={busy} onValueChange={(next) => { if (next) { setType(next); setFieldId(null); } }} />
        </div>
        {type !== 'table' && <div className="grid gap-1.5">
          <Label>{type === 'board' ? 'Group by' : 'Date column'}</Label>
          <SearchableSelect items={candidates} value={field ?? null} getItemId={(item) => item.id} getItemLabel={(item) => item.name}
            ariaLabel={type === 'board' ? 'Group by' : 'Date column'} placeholder="Choose column" fullWidth disabled={busy || !candidates.length}
            onValueChange={(next) => setFieldId(next?.id ?? null)} />
          {!candidates.length && <p className="text-xs text-muted-foreground">Add a {type === 'board' ? 'single-select' : 'date'} column to use this layout.</p>}
        </div>}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={!layout || (creating && !name.trim()) || busy}>{creating ? 'Save' : 'Apply'}</Button>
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
