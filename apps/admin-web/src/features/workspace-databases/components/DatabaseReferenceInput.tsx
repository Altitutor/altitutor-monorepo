'use client';

import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, EntityChip, EntityChipIcon, Input } from '@altitutor/ui';
import { X } from 'lucide-react';
import { listWorkspaceItems } from '@/features/files-workspace/api/files';
import { defaultWorkspaceSort, readWorkspaceFilters } from '@/features/files-workspace/catalog';
import { getEntityDisplayText } from '@/features/command-palette/utils/entityFormatters';
import { MentionList, type MentionListRef } from '@/shared/components/MentionList';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { adminMentionGroupByType } from '@/shared/utils/adminMentionGroups';
import { openEntityReference } from '@/shared/utils/entityReference';
import type { DatabaseCellValue, DatabaseEntityReference, WorkspaceDatabaseField } from '../contract';

export function databaseReferences(value: DatabaseCellValue): DatabaseEntityReference[] {
  if (Array.isArray(value)) return value;
  return value && typeof value === 'object' ? [value] : [];
}

export function isDatabaseReferenceField(field: WorkspaceDatabaseField) {
  return field.type === 'entity' || field.type === 'entities' || field.type === 'file';
}

function LegacyFileChip({ id }: { id: string }) {
  const { data } = useQuery({
    queryKey: ['database-file-label', id],
    queryFn: async ({ signal }) => {
      const response = await getSupabaseClient().from('vadmin_workspace_items').select('kind, name')
        .eq('id', id).in('kind', ['file', 'document']).is('deleted_at', null).abortSignal(signal).maybeSingle();
      if (response.error) throw response.error;
      return response.data;
    },
  });
  const type = data?.kind === 'document' ? 'note' : 'workspace-file';
  return <EntityChip entityType={type} entityId={id} label={data?.name ?? 'Linked item'} onClick={() => openEntityReference(type, id)} />;
}

export function DatabaseReferenceChips({ field, value }: { field: WorkspaceDatabaseField; value: DatabaseCellValue }) {
  if (field.type === 'file' && typeof value === 'string') return <LegacyFileChip id={value} />;
  return databaseReferences(value).map((reference) => {
    const type = reference.kind ?? field.entityType ?? 'file';
    return <EntityChip key={reference.id} entityType={type} entityId={reference.id} label={reference.label}
      onClick={() => openEntityReference(type, reference.id)} />;
  });
}

export function DatabaseReferenceInput({ field, value, onChange, disabled, confirmMultiple }: {
  field: WorkspaceDatabaseField;
  value: DatabaseCellValue;
  onChange: (value: DatabaseCellValue) => void;
  disabled?: boolean;
  confirmMultiple?: boolean;
}) {
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState(value);
  const mentionList = useRef<MentionListRef>(null);
  const multiple = field.type === 'entities';
  const legacy = field.type === 'file';
  const entityType = legacy ? 'file' : field.entityType ?? 'file';
  const selected = confirmMultiple && multiple ? draft : value;
  const references = databaseReferences(selected);
  const files = useQuery({
    queryKey: ['database-workspace-entities', search.trim()],
    enabled: entityType === 'file' && search.trim().length >= 2,
    queryFn: async ({ signal }) => (await listWorkspaceItems({
      folderId: null, search: search.trim(), trash: false, sort: defaultWorkspaceSort, offset: 0,
      filters: readWorkspaceFilters({ kind: ['file', 'document'] }),
    }, signal)).filter(({ kind }) => kind === 'file' || kind === 'document'),
  });

  function setValue(next: DatabaseCellValue) {
    if (confirmMultiple && multiple) setDraft(next);
    else onChange(next);
  }

  function select(reference: DatabaseEntityReference) {
    if (legacy) setValue(reference.id);
    else if (!multiple) setValue(reference);
    else if (references.length < 25 && !references.some(({ id }) => id === reference.id)) setValue([...references, reference]);
    setSearch('');
  }

  return (
    <div className="grid min-w-0 gap-2">
      {selected !== null && (multiple ? references.map((reference) => (
        <div key={reference.id} className="flex items-center justify-between gap-1">
          <DatabaseReferenceChips field={field} value={reference} />
          <Button type="button" variant="ghost" size="icon" className="size-6" aria-label={`Remove ${reference.label}`} disabled={disabled}
            onClick={() => {
              const next = references.filter(({ id }) => id !== reference.id);
              setValue(next.length ? next : null);
            }}><X className="size-3.5" /></Button>
        </div>
      )) : <div className="flex items-center justify-between gap-1">
        <DatabaseReferenceChips field={field} value={selected} />
        <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => setValue(null)}>Clear</Button>
      </div>)}
      <Input aria-label={field.name} value={search} maxLength={150} disabled={disabled} onChange={(event) => setSearch(event.target.value)}
        placeholder={legacy ? 'Search Files' : 'Search for a record'} onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (!legacy && mentionList.current?.onKeyDown({ event: event.nativeEvent })) event.preventDefault();
        }} />
      {entityType === 'file' && files.data && search.trim().length >= 2 && (
        <div className="grid max-h-40 gap-1 overflow-auto">
          {files.data.filter(({ id }) => !references.some((reference) => reference.id === id)).map((file) => (
            <Button key={file.id} type="button" variant="ghost" size="sm" className="min-w-0 justify-start gap-2"
              disabled={disabled} onClick={() => select({ id: file.id, label: file.name.slice(0, 200), kind: file.kind === 'document' ? 'note' : 'workspace-file' })}>
              <EntityChipIcon entityType={file.kind === 'document' ? 'note' : 'file'} /><span className="truncate">{file.name}</span>
            </Button>
          ))}
        </div>
      )}
      {!legacy && !disabled && <MentionList ref={mentionList} items={[]} query={search} types={[adminMentionGroupByType[entityType]]}
        excludeEntityIds={references.map(({ id }) => id)} command={(candidate) => {
          if (candidate.type !== entityType) return;
          const label = getEntityDisplayText(candidate).title.trim().slice(0, 200) || field.name;
          select({ id: candidate.id, label, ...(candidate.type === 'file' ? { kind: 'file' as const } : {}) });
        }} />}
      {confirmMultiple && multiple && <Button type="button" size="sm" disabled={disabled} className="justify-self-end"
        onClick={() => onChange(draft)}>Apply</Button>}
    </div>
  );
}
