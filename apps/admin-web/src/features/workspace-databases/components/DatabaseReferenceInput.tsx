'use client';

import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, EntityChip, EntityChipIcon, entityChipStyles, Input, Popover, PopoverAnchor, PopoverContent } from '@altitutor/ui';
import { X } from 'lucide-react';
import { listWorkspaceItems } from '@/features/files-workspace/api/files';
import { defaultWorkspaceSort, readWorkspaceFilters } from '@/features/files-workspace/catalog';
import { getEntityDisplayText } from '@/features/command-palette/utils/entityFormatters';
import { excludeDoneEntities } from '@/features/command-palette/utils/excludeDoneEntities';
import { useEntitySearch } from '@/shared/hooks/useEntitySearch';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { adminMentionGroupByType } from '@/shared/utils/adminMentionGroups';
import { openEntityReference } from '@/shared/utils/entityReference';
import { cn } from '@/shared/utils';
import type { DatabaseCellValue, DatabaseEntityReference, WorkspaceDatabaseField } from '../contract';

export function databaseReferences(value: DatabaseCellValue): DatabaseEntityReference[] {
  if (Array.isArray(value)) return value.filter((item): item is DatabaseEntityReference => typeof item !== 'string');
  return value && typeof value === 'object' ? [value] : [];
}

export function isDatabaseReferenceField(field: WorkspaceDatabaseField) {
  return field.type === 'entity' || field.type === 'entities' || field.type === 'file';
}

function ReferenceChip({ type, id, label, editable }: { type: string; id: string; label: string; editable: boolean }) {
  return editable
    ? <span className={cn(entityChipStyles, 'cursor-default')}><EntityChipIcon entityType={type} /><span className="truncate">{label}</span></span>
    : <EntityChip entityType={type} entityId={id} label={label} onClick={() => openEntityReference(type, id)} />;
}

function LegacyFileChip({ id, editable }: { id: string; editable: boolean }) {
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
  return <ReferenceChip type={type} id={id} label={data?.name ?? 'Linked item'} editable={editable} />;
}

export function DatabaseReferenceChips({ field, value, editable = false }: { field: WorkspaceDatabaseField; value: DatabaseCellValue; editable?: boolean }) {
  if (field.type === 'file' && typeof value === 'string') return <LegacyFileChip id={value} editable={editable} />;
  return databaseReferences(value).map((reference) => {
    const type = reference.kind ?? field.entityType ?? 'file';
    return <ReferenceChip key={reference.id} type={type} id={reference.id} label={reference.label} editable={editable} />;
  });
}

export function DatabaseReferenceInput({ field, value, onChange, disabled, confirmMultiple, autoFocus, onCancel }: {
  field: WorkspaceDatabaseField;
  value: DatabaseCellValue;
  onChange: (value: DatabaseCellValue) => void;
  disabled?: boolean;
  confirmMultiple?: boolean;
  autoFocus?: boolean;
  onCancel?: () => void;
}) {
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState(value);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const suggestionId = useId();
  const multiple = field.type === 'entities';
  const legacy = field.type === 'file';
  const entityType = legacy ? 'file' : field.entityType ?? 'file';
  const selected = confirmMultiple && multiple ? draft : value;
  const references = databaseReferences(selected);
  const query = search.trim();
  const showSuggestions = open && !disabled && query.length >= 2;
  const mentions = useEntitySearch({
    search: query, enabled: showSuggestions && !legacy,
    types: [adminMentionGroupByType[entityType]], debounceMs: 200,
  });
  const files = useQuery({
    queryKey: ['database-workspace-entities', query],
    enabled: entityType === 'file' && showSuggestions,
    queryFn: async ({ signal }) => (await listWorkspaceItems({
      folderId: null, search: query, trash: false, sort: defaultWorkspaceSort, offset: 0,
      filters: readWorkspaceFilters({ kind: ['file', 'document'] }),
    }, signal)).filter(({ kind }) => kind === 'file' || kind === 'document'),
  });
  const workspaceMatches: DatabaseEntityReference[] = entityType === 'file' ? (files.data ?? []).map((file) => ({
    id: file.id, label: file.name.slice(0, 200), kind: file.kind === 'document' ? 'note' : 'workspace-file',
  })) : [];
  const directMatches: DatabaseEntityReference[] = legacy || mentions.query !== query ? [] : excludeDoneEntities(mentions.results)
    .filter((candidate) => candidate.type === entityType)
    .map((candidate) => ({
      id: candidate.id, label: getEntityDisplayText(candidate).title.trim().slice(0, 200) || field.name,
      ...(candidate.type === 'file' ? { kind: 'file' as const } : {}),
    }));
  const matches = [...new Map([...directMatches, ...workspaceMatches].map((item) => [item.id, item])).values()]
    .filter(({ id }) => id !== selected && !references.some((reference) => reference.id === id));
  const activeIndex = Math.min(active, matches.length - 1);
  const loading = (!legacy && (mentions.query !== query || mentions.isLoading)) || (entityType === 'file' && files.isFetching);

  function setValue(next: DatabaseCellValue) {
    if (confirmMultiple && multiple) setDraft(next);
    else onChange(next);
  }

  function select(reference: DatabaseEntityReference) {
    if (legacy) setValue(reference.id);
    else if (!multiple) setValue(reference);
    else if (references.length < 25 && !references.some(({ id }) => id === reference.id)) setValue([...references, reference]);
    setSearch('');
    setActive(0);
    setOpen(false);
    input.current?.focus();
  }

  function chooseActive(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      setOpen(false);
      onCancel?.();
    } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && showSuggestions && matches.length) {
      event.preventDefault();
      const step = event.key === 'ArrowUp' ? -1 : 1;
      const next = (activeIndex + step + matches.length) % matches.length;
      setActive(next);
      document.getElementById(`${suggestionId}-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && showSuggestions) {
      event.preventDefault();
      event.stopPropagation();
      const match = matches[activeIndex];
      if (match) select(match);
    }
  }

  return (
    <div className="grid min-w-0 gap-1.5 p-1" onBlur={({ currentTarget, relatedTarget }) => {
      if (relatedTarget instanceof Node && !currentTarget.contains(relatedTarget)) onCancel?.();
    }}>
      {selected !== null && <div className="flex min-w-0 flex-wrap items-center gap-1">
        {multiple ? references.map((reference) => (
          <div key={reference.id} className="flex items-center gap-0.5">
            <DatabaseReferenceChips field={field} value={reference} editable />
            <Button type="button" variant="ghost" size="icon" className="size-6" aria-label={`Remove ${reference.label}`} disabled={disabled}
              onClick={() => {
                const next = references.filter(({ id }) => id !== reference.id);
                setValue(next.length ? next : null);
              }}><X className="size-3.5" /></Button>
          </div>
        )) : <>
          <DatabaseReferenceChips field={field} value={selected} editable />
          <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => setValue(null)}>Clear</Button>
        </>}
      </div>}
      <div className="flex min-w-0 items-center gap-1">
        <Popover open={showSuggestions} onOpenChange={setOpen}>
          <PopoverAnchor asChild>
            <Input ref={input} autoFocus={autoFocus} role="combobox" aria-label={field.name} aria-expanded={showSuggestions}
              aria-autocomplete="list" aria-controls={showSuggestions ? suggestionId : undefined}
              aria-activedescendant={showSuggestions && activeIndex >= 0 ? `${suggestionId}-${activeIndex}` : undefined}
              className="h-8 min-w-0" value={search} maxLength={150} disabled={disabled}
              onChange={(event) => { setSearch(event.target.value); setActive(0); setOpen(true); }}
              placeholder={legacy ? 'Search Files' : 'Search for a record'} onKeyDown={chooseActive} />
          </PopoverAnchor>
          <PopoverContent side="bottom" align="start" className="w-[22rem] max-w-[calc(100vw-2rem)] p-1"
            onOpenAutoFocus={(event) => event.preventDefault()} onCloseAutoFocus={(event) => event.preventDefault()}
            onEscapeKeyDown={(event) => { event.preventDefault(); setOpen(false); onCancel?.(); }}
            onInteractOutside={(event) => { if (event.target === input.current) event.preventDefault(); }}>
            <div id={suggestionId} role="listbox" aria-label={`${field.name} suggestions`} className="max-h-44 overflow-auto">
              {!matches.length && <p className="px-2 py-1.5 text-sm text-muted-foreground">{loading ? 'Searching…' : (mentions.hasError || files.isError) ? 'Could not load suggestions' : 'No results found'}</p>}
              {matches.map((reference, index) => (
                <Button key={reference.id} id={`${suggestionId}-${index}`} type="button" variant="ghost" size="sm"
                  role="option" aria-selected={index === activeIndex} tabIndex={-1} disabled={multiple && references.length >= 25}
                  className={cn('w-full min-w-0 justify-start gap-2', index === activeIndex && 'bg-muted')}
                  onPointerMove={() => setActive(index)} onMouseDown={(event) => event.preventDefault()} onClick={() => select(reference)}>
                  <EntityChipIcon entityType={reference.kind ?? entityType} /><span className="truncate">{reference.label}</span>
                </Button>
              ))}
            </div>
          </PopoverContent>
        </Popover>
        {confirmMultiple && multiple && <Button type="button" size="sm" className="h-8 shrink-0"
          disabled={disabled} onClick={() => onChange(draft)}>Apply</Button>}
      </div>
    </div>
  );
}
