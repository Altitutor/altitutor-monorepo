'use client';

import { useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { Button, Input, SearchableSelectInline, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@altitutor/ui';
import { AdminDialogShell } from '@/shared/components/dialog-shell';
import { cn } from '@/shared/utils';
import { databaseOptionColors, type DatabaseCellValue, type DatabaseOptionColor, type DatabaseSelectOption, type WorkspaceDatabaseField } from '../contract';

const colorClasses: Record<DatabaseOptionColor, string> = {
  gray: 'bg-muted text-muted-foreground',
  red: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
  orange: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300',
  amber: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  green: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300',
  teal: 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300',
  blue: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  violet: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300',
  pink: 'bg-pink-100 text-pink-800 dark:bg-pink-950 dark:text-pink-300',
};

export function DatabaseOptionPill({ option, color = 'gray' }: { option: string; color?: DatabaseOptionColor }) {
  return <span className={cn('inline-flex min-w-0 max-w-full items-center rounded-full px-1.5 py-0.5 text-xs font-medium leading-tight', colorClasses[color])}>
    <span className="truncate">{option}</span>
  </span>;
}

export function databaseSelectedOptions(value: DatabaseCellValue | undefined): string[] {
  if (typeof value === 'string') return [value];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function nextColor(index: number): DatabaseOptionColor {
  return databaseOptionColors[1 + (index % (databaseOptionColors.length - 1))] ?? 'gray';
}

type Choice = { label: string; create?: true };
const choiceId = (choice: Choice) => choice.create ? 'create:' + choice.label : 'option:' + choice.label;
const choiceLabel = (choice: Choice) => choice.label;

export function DatabaseSelectPicker({ field, initial, onSave, onCreate }: {
  field: WorkspaceDatabaseField;
  initial: DatabaseCellValue;
  onSave: (value: DatabaseCellValue) => void;
  onCreate?: (option: string, value: string | string[], color: DatabaseOptionColor) => void;
}) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(() => databaseSelectedOptions(initial).map((label): Choice => ({ label })));
  const typed = search.trim();
  const matched = field.options.filter((label) => label.toLowerCase().includes(typed.toLowerCase()));
  const choices: Choice[] = matched.map((label) => ({ label }));
  if (onCreate && typed && typed.length <= 100 && field.options.length < 100
    && !field.options.some((label) => label.toLowerCase() === typed.toLowerCase())) {
    choices.push({ label: typed, create: true });
  }
  const renderChoice = (choice: Choice, checked: boolean) => choice.create
    ? <span className="flex min-w-0 items-center gap-2"><Plus className="size-4 shrink-0" /><span className="truncate">Create “{choice.label}”</span></span>
    : <span className="flex min-w-0 items-center gap-2">
        <Check className={cn('size-4 shrink-0', !checked && 'opacity-0')} />
        <DatabaseOptionPill option={choice.label} color={field.optionColors?.[choice.label]} />
      </span>;
  const props = {
    items: choices,
    getItemId: choiceId,
    getItemLabel: choiceLabel,
    searchPlaceholder: 'Find or create an option',
    emptyMessage: 'No matching options',
    onSearchChange: setSearch,
    renderItem: renderChoice,
  };
  if (field.type === 'multiselect') {
    return (
      <div>
        <SearchableSelectInline {...props} multiSelect value={selected} onValueChange={(values) => {
          const created = values.find((choice) => choice.create);
          if (created && onCreate) onCreate(created.label, values.map(({ label }) => label), nextColor(field.options.length));
          else setSelected(values);
        }} />
        <div className="flex justify-end border-t p-2">
          <Button type="button" size="sm" onClick={() => onSave(selected.length ? selected.map(({ label }) => label) : null)}>Apply</Button>
        </div>
      </div>
    );
  }
  return <SearchableSelectInline {...props} value={selected[0] ?? null} allowClear clearLabel="Clear value" onValueChange={(choice) => {
    if (choice?.create && onCreate) onCreate(choice.label, choice.label, nextColor(field.options.length));
    else onSave(choice?.label ?? null);
  }} />;
}

type EditableOption = DatabaseSelectOption & { key: string };

export function DatabaseOptionsDialog({ field, busy, error, onClose, onSave }: {
  field: WorkspaceDatabaseField;
  busy: boolean;
  error?: string;
  onClose: () => void;
  onSave: (options: DatabaseSelectOption[]) => void;
}) {
  const [options, setOptions] = useState<EditableOption[]>(() => field.options.map((label, index) => ({
    key: `existing:${index}`, previousLabel: label, label, color: field.optionColors?.[label] ?? 'gray',
  })));

  function updateOption(key: string, change: Partial<DatabaseSelectOption>) {
    setOptions((current) => current.map((option) => option.key === key ? { ...option, ...change } : option));
  }

  const labels = options.map(({ label }) => label.trim());
  const valid = labels.every(Boolean) && new Set(labels).size === labels.length;
  const hasRemovals = field.options.some((label) => !options.some((option) => option.previousLabel === label));
  return (
    <AdminDialogShell open title="Edit options" subtitle={field.name} onClose={onClose} closeDisabled={busy}
      bodyClassName="max-h-[55vh] min-h-0 overflow-y-auto"
      footer={<>
        <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" form="database-options" disabled={!valid || busy}>Save options</Button>
      </>}>
      <form id="database-options" className="grid gap-3" onSubmit={(event) => {
        event.preventDefault();
        if (valid && !busy) onSave(options.map(({ label, previousLabel, color }) => ({ previousLabel, label: label.trim(), color })));
      }}>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {options.map((option, index) => (
          <div key={option.key} className="grid grid-cols-[minmax(0,1fr)_8rem_auto] items-center gap-2">
            <Input aria-label={`Option ${index + 1} name`} value={option.label} disabled={busy} maxLength={100}
              onChange={(event) => updateOption(option.key, { label: event.target.value })} />
            <Select value={option.color} disabled={busy} onValueChange={(color: DatabaseOptionColor) => updateOption(option.key, { color })}>
              <SelectTrigger aria-label={`Color for option ${index + 1}`}><SelectValue /></SelectTrigger>
              <SelectContent>
                {databaseOptionColors.map((color) => <SelectItem key={color} value={color}>
                  <DatabaseOptionPill option={color[0].toUpperCase() + color.slice(1)} color={color} />
                </SelectItem>)}
              </SelectContent>
            </Select>
            <Button type="button" size="icon" variant="ghost" disabled={busy} aria-label={`Delete option ${index + 1}`}
              onClick={() => setOptions((current) => current.filter(({ key }) => key !== option.key))}><Trash2 className="size-4 text-destructive" /></Button>
          </div>
        ))}
        {hasRemovals && <p className="text-sm text-muted-foreground">Saving removes deleted options from existing records.</p>}
        {!valid && <p className="text-sm text-destructive">Enter a unique name for each option.</p>}
        <Button type="button" variant="outline" size="sm" className="justify-self-start gap-2" disabled={busy || options.length >= 100}
          onClick={() => setOptions((current) => [...current, {
            key: crypto.randomUUID(), previousLabel: null, label: '', color: nextColor(current.length),
          }])}><Plus className="size-4" /> Add option</Button>
      </form>
    </AdminDialogShell>
  );
}
