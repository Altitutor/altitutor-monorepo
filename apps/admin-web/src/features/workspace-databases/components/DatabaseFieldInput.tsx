'use client';

import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, SmartDatePickerPopover } from '@altitutor/ui';
import type { DatabaseCellValue, WorkspaceDatabaseField } from '../contract';
import { DatabaseReferenceInput, isDatabaseReferenceField } from './DatabaseReferenceInput';

const emptyOption = '__empty__';

export function DatabaseFieldInput({ field, value, onChange, disabled }: {
  field: WorkspaceDatabaseField;
  value: DatabaseCellValue;
  onChange: (value: DatabaseCellValue) => void;
  disabled?: boolean;
}) {
  if (isDatabaseReferenceField(field)) {
    return <DatabaseReferenceInput field={field} value={value} onChange={onChange} disabled={disabled} />;
  }
  if (field.type === 'date') {
    return (
      <SmartDatePickerPopover name={field.name} disabled={disabled} value={typeof value === 'string' ? value : null}
        onChange={(next) => onChange(next?.split('T')[0] ?? null)}>
        <Button type="button" variant="outline" aria-label={field.name} disabled={disabled}>{typeof value === 'string' ? value : 'Choose date'}</Button>
      </SmartDatePickerPopover>
    );
  }
  if (field.type === 'checkbox' || field.type === 'select') {
    const options = field.type === 'checkbox'
      ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]
      : field.options.map((option, index) => ({ value: String(index), label: option }));
    const selected = field.type === 'checkbox'
      ? value === true ? 'yes' : value === false ? 'no' : emptyOption
      : options.find(({ label }) => label === value)?.value ?? emptyOption;
    return (
      <Select disabled={disabled} value={selected} onValueChange={(next) => {
        onChange(next === emptyOption ? null : field.type === 'checkbox' ? next === 'yes' : options[Number(next)]?.label ?? null);
      }}>
        <SelectTrigger aria-label={field.name}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={emptyOption}>Not set</SelectItem>
          {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
        </SelectContent>
      </Select>
    );
  }
  const numeric = field.type === 'number' || field.type === 'formula';
  return (
    <Input aria-label={field.name} value={value == null ? '' : String(value)} disabled={disabled}
      type={numeric ? 'number' : field.type === 'url' ? 'url' : 'text'} step={numeric ? 'any' : undefined}
      maxLength={field.type === 'url' ? 2048 : 8000}
      onChange={(event) => {
        const next = event.target.value;
        if (!next) onChange(null);
        else if (numeric) {
          const number = event.target.valueAsNumber;
          if (Number.isFinite(number)) onChange(number);
        } else onChange(next);
      }} />
  );
}
