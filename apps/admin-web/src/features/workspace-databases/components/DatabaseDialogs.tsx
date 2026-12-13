'use client';

import { useState, type ReactNode } from 'react';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Input, Label, SearchableSelect } from '@altitutor/ui';
import { useFolders } from '@/features/notes/api/queries';
import { databaseFormula, type CreateDatabaseSelectOption, type DatabaseFormula, type WorkspaceDatabaseField, type WorkspaceDatabaseRecord } from '../contract';
import type { DatabaseCellWrites } from '../hooks/useDatabaseCellWrites';
import { DatabaseCellEditor, formatDatabaseValue } from './DatabaseCellEditor';
import { AdminDialogShell } from '@/shared/components/dialog-shell';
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

export function DatabaseRecordDialog({ number, record, fields, edits, loading, hasError, readOnly, busy, error, schemaRevision, onCreateOption, onRecordAction, onClose }: {
  number?: number;
  record?: WorkspaceDatabaseRecord;
  fields: WorkspaceDatabaseField[];
  edits: DatabaseCellWrites;
  loading: boolean;
  hasError: boolean;
  readOnly: boolean;
  busy: boolean;
  error?: string;
  schemaRevision?: number;
  onCreateOption?: (operation: CreateDatabaseSelectOption) => void;
  onRecordAction: (record: WorkspaceDatabaseRecord) => void;
  onClose: () => void;
}) {
  const title = number ? `Record ${number}` : 'Record';
  const firstField = fields[0];
  const name = firstField && firstField.type === 'text' ? formatDatabaseValue(record?.cells[firstField.id]?.value).slice(0, 120) : '';
  const unresolved = record && Object.values(edits.writes).some((write) => write.recordId === record.id);
  return (
    <AdminDialogShell open title={title} subtitle={name || 'Record details'} onClose={onClose} closeDisabled={busy}
      bodyClassName="min-h-0 overflow-y-auto"
      footer={<>
        {record && !readOnly && <Button type="button" variant={record.deletedAt ? 'outline' : 'destructive'}
          disabled={busy || !!unresolved} onClick={() => onRecordAction(record)}>
          {record.deletedAt ? 'Restore record' : 'Move record to trash'}
        </Button>}
        <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Done</Button>
      </>}>
      {error && <p role="alert" className="mb-3 text-sm text-destructive">{error}</p>}
      {loading && <p role="status" className="text-sm text-muted-foreground">Loading record…</p>}
      {!loading && !record && <p role="alert" className="text-sm text-muted-foreground">{hasError ? 'Could not open this record.' : 'This record is unavailable.'}</p>}
      {record && (
        <div className="grid gap-3">
          <DatabaseWriteNotices fields={fields} edits={edits} recordId={record.id} />
          {fields.map((field) => (
            <div key={field.id} className="grid grid-cols-[minmax(6rem,1fr)_minmax(0,2fr)] items-center gap-2 rounded border px-2 py-1">
              <span className="min-w-0 break-words text-sm font-medium">{field.name}</span>
              <DatabaseCellEditor recordId={record.id} field={field} cell={record.cells[field.id]} edits={edits}
                readOnly={readOnly || !!record.deletedAt} schemaRevision={schemaRevision} onCreateOption={onCreateOption} />
            </div>
          ))}
          {!fields.length && <p className="text-sm text-muted-foreground">Add a column to enter a value.</p>}
        </div>
      )}
    </AdminDialogShell>
  );
}
