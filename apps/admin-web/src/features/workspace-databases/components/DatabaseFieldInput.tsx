'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@altitutor/ui';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { defaultWorkspaceSort, listWorkspaceItems } from '@/features/files-workspace/api/files';
import { workspaceFileHref } from '@/features/files-workspace/constants';
import type { DatabaseCellValue, WorkspaceDatabaseField } from '../contract';

const emptyOption = '__empty__';

function FilesValue({ value, name, onChange, disabled }: {
  value: DatabaseCellValue;
  name: string;
  onChange: (value: DatabaseCellValue) => void;
  disabled?: boolean;
}) {
  const [search, setSearch] = useState('');
  const storedId = typeof value === 'string' ? value : null;
  const matchedItems = useQuery({
    queryKey: ['database-files-picker', search.trim()],
    enabled: search.trim().length >= 2,
    queryFn: async ({ signal }) => (await listWorkspaceItems({
      folderId: null, search: search.trim(), trash: false, sort: defaultWorkspaceSort, offset: 0,
    }, signal)).filter(({ kind }) => kind === 'file' || kind === 'document'),
  });
  const item = useQuery({
    queryKey: ['database-file-label', storedId],
    enabled: !!storedId,
    queryFn: async ({ signal }) => {
      const response = await getSupabaseClient().from('vadmin_workspace_items').select('kind, name')
        .eq('id', storedId!).in('kind', ['file', 'document']).is('deleted_at', null).abortSignal(signal).maybeSingle();
      if (response.error) throw response.error;
      return response.data;
    },
  });

  return (
    <div className="space-y-2">
      {storedId && <div className="flex flex-wrap items-center justify-between gap-2">
        {item.data?.name
          ? <Link href={item.data.kind === 'document' ? `/documents/${encodeURIComponent(storedId)}` : workspaceFileHref(storedId)}
              className="text-sm font-medium text-primary underline-offset-2 hover:underline">{item.data.name}</Link>
          : <span className="text-sm text-muted-foreground">{item.isPending ? 'Loading linked item…' : 'Linked item unavailable'}</span>}
        <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => onChange(null)}>Clear</Button>
      </div>}
      <Input aria-label={name} value={search} disabled={disabled} onChange={(event) => setSearch(event.target.value)} placeholder="Find an item in Files" />
      {search.trim().length >= 2 && (
        <div className="max-h-40 space-y-1 overflow-auto rounded-md border p-1">
          {matchedItems.isPending && <p role="status" className="p-2 text-xs text-muted-foreground">Searching Files…</p>}
          {matchedItems.isError && <p role="alert" className="p-2 text-xs text-destructive">Could not search Files.</p>}
          {matchedItems.isSuccess && !matchedItems.data.length && <p className="p-2 text-xs text-muted-foreground">No matching files or documents.</p>}
          {matchedItems.data?.map((candidate) => (
            <Button key={candidate.id} type="button" variant="ghost" size="sm" className="w-full min-w-0 justify-start"
              disabled={disabled} onClick={() => { onChange(candidate.id); setSearch(''); }}>
              <span className="truncate">{candidate.name}</span>
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

export function DatabaseFieldInput({ field, value, onChange, disabled }: {
  field: WorkspaceDatabaseField;
  value: DatabaseCellValue;
  onChange: (value: DatabaseCellValue) => void;
  disabled?: boolean;
}) {
  if (field.type === 'file') {
    return <FilesValue name={field.name} value={value} onChange={onChange} disabled={disabled} />;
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
  return (
    <Input aria-label={field.name} value={value == null ? '' : String(value)} disabled={disabled}
      type={field.type === 'number' || field.type === 'date' || field.type === 'url' ? field.type : 'text'}
      maxLength={field.type === 'url' ? 2048 : 8000}
      onChange={(event) => {
        const next = event.target.value;
        if (!next) onChange(null);
        else if (field.type === 'number') {
          const number = event.target.valueAsNumber;
          if (Number.isFinite(number)) onChange(number);
        } else onChange(next);
      }} />
  );
}
