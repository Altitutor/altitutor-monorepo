'use client';

import { useMutation } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Button } from './button';
import { Label } from './label';
import { SearchableSelect } from './searchable-select';
import { SearchableSelectFieldTrigger } from './searchable-select-field-trigger';

const supportedTimezones = [...Intl.supportedValuesOf('timeZone'), 'UTC'];
const timezoneLabel = (timezone: string) => timezone.replaceAll('_', ' ');

interface TimezoneSettingFormProps {
  current: string | null;
  label: string;
  description: string;
  saveLabel: string;
  successMessage: string;
  allowVenueDefault?: boolean;
  onSave: (timezone: string | null) => Promise<void>;
}

export function TimezoneSettingForm({
  current,
  label,
  description,
  saveLabel,
  successMessage,
  allowVenueDefault = false,
  onSave,
}: TimezoneSettingFormProps) {
  const fieldId = useId();
  const [draft, setDraft] = useState<string | null | undefined>();
  const selected = draft === undefined ? current : draft;
  const timezones = current && !supportedTimezones.includes(current)
    ? [...supportedTimezones, current] : supportedTimezones;
  const save = useMutation({
    mutationFn: onSave,
    onSuccess: () => setDraft(undefined),
  });
  const canSave = draft !== undefined && draft !== current && (allowVenueDefault || draft !== null) && !save.isPending;

  return (
    <form
      className="max-w-md space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) save.mutate(draft);
      }}
    >
      <div className="space-y-2">
        <Label htmlFor={fieldId}>{label}</Label>
        <SearchableSelect
          items={timezones}
          value={selected}
          getItemId={(timezone) => timezone}
          getItemLabel={timezoneLabel}
          onValueChange={(timezone) => {
            setDraft(timezone);
            save.reset();
          }}
          allowClear={allowVenueDefault}
          clearLabel="Use venue timezone"
          searchPlaceholder="Search by city or timezone"
          disabled={save.isPending}
          fullWidth
          trigger={<SearchableSelectFieldTrigger id={fieldId}>
            {selected ? timezoneLabel(selected) : 'Use venue timezone'}
          </SearchableSelectFieldTrigger>}
        />
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <Button type="submit" disabled={!canSave}>{save.isPending ? 'Saving…' : saveLabel}</Button>
      {save.error && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
      {save.isSuccess && <p role="status" className="text-sm text-muted-foreground">{successMessage}</p>}
    </form>
  );
}
