'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Input, SearchableSelectInline } from '@altitutor/ui';
import type { LucideIcon } from 'lucide-react';
import { PRIORITY_OPTIONS } from '@/shared/constants/entity-properties';
import { ESTIMATE_OPTIONS, getStatusIcon, TASK_STATUS_OPTIONS } from '@/features/tasks/utils/taskUtils';
import { getIssueStatusIcon, ISSUE_STATUS_OPTIONS } from '@/features/issues/utils/issueUtils';
import { getProjectStatusIcon, PROJECT_STATUS_OPTIONS } from '@/features/projects/utils/projectUtils';
import { useStaffSearch } from '@/features/tasks/hooks/useStaffSearch';
import { useIssues } from '@/features/issues/api/queries';
import { useProjects } from '@/features/projects/api/queries';
import { patchWorkItem, readWorkItem, type EditRecord } from './api';

type WorkKind = 'task' | 'issue' | 'project';
type Option = { value: string | number | null; label: string; icon?: LucideIcon };
type Apply = (changes: EditRecord) => void;

export function isInlineWorkItemKind(kind: string): kind is WorkKind {
  return kind === 'task' || kind === 'issue' || kind === 'project';
}

const statuses = {
  task: TASK_STATUS_OPTIONS.map((option) => ({ ...option, icon: getStatusIcon(option.value) })),
  issue: ISSUE_STATUS_OPTIONS.map((option) => ({ ...option, icon: getIssueStatusIcon(option.value) })),
  project: PROJECT_STATUS_OPTIONS.map((option) => ({ ...option, icon: getProjectStatusIcon(option.value) })),
};
const editColumn: Record<string, string> = {
  'set-status': 'status',
  'set-priority': 'priority',
  'set-assignee': 'assigned_to',
  'set-lead': 'project_lead_id',
  'set-members': 'member_ids',
  'set-estimate': 'estimate',
  'set-start-date': 'start_date',
  'set-target-date': 'target_date',
  'set-due-date': 'due_date',
};
const optionId = (option: Option) => String(option.value);
const optionLabel = (option: Option) => option.label;

function OptionList({ options, value, apply, allowClear = false }: {
  options: Option[];
  value: EditRecord[string];
  apply: (value: Option['value']) => void;
  allowClear?: boolean;
}) {
  return <SearchableSelectInline items={options} value={options.find((option) => option.value === value) ?? null}
    onValueChange={(option) => apply(option?.value ?? null)} getItemId={optionId} getItemLabel={optionLabel}
    allowClear={allowClear} renderItem={(option) => <span className="flex items-center gap-2">
      {option.icon && <option.icon aria-hidden className="size-4" />}{option.label}
    </span>} />;
}

function StaffProperty({ column, value, apply }: { column: string; value: EditRecord[string]; apply: Apply }) {
  const [search, setSearch] = useState('');
  const { staff, isLoading } = useStaffSearch(search, true);
  const options = staff.map((person) => ({ value: person.id, label: `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim() }));
  const common = {
    items: options, getItemId: (person: (typeof options)[number]) => person.value,
    getItemLabel: (person: (typeof options)[number]) => person.label,
    loading: isLoading, searchPlaceholder: 'Search staff…', onSearchChange: setSearch,
  };
  if (column === 'member_ids') {
    const selected = Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
    const visibleIds = new Set(options.map((option) => option.value));
    return <SearchableSelectInline {...common} multiSelect value={options.filter(({ value }) => selected.includes(value))}
      onValueChange={(next) => apply({ [column]: [...selected.filter((id) => !visibleIds.has(id)), ...next.map(({ value }) => value)] })} />;
  }
  return <SearchableSelectInline {...common} allowClear clearLabel="Unassigned"
    value={options.find((option) => option.value === value) ?? null} onValueChange={(option) => apply({ [column]: option?.value ?? null })} />;
}

function TaskLinkProperty({ record, apply }: { record: EditRecord; apply: Apply }) {
  const { data: issues = [] } = useIssues();
  const { data: projects = [] } = useProjects();
  const options = [
    ...issues.map(({ id, name }) => ({ value: `issue:${id}`, label: `Issue · ${name}` })),
    ...projects.map(({ id, name }) => ({ value: `project:${id}`, label: `Project · ${name}` })),
  ];
  return <OptionList options={options} allowClear
    value={record.issue_id ? `issue:${record.issue_id}` : record.project_id ? `project:${record.project_id}` : null}
    apply={(choice) => {
      const [type, id] = typeof choice === 'string' ? choice.split(':') : [];
      apply({ issue_id: type === 'issue' ? id : null, project_id: type === 'project' ? id : null });
    }} />;
}

function DateProperty({ value, apply }: { value: EditRecord[string]; apply: (date: string | null) => void }) {
  const [date, setDate] = useState(typeof value === 'string' ? value.split('T')[0] : '');
  return <div className="flex gap-2 p-2">
    <Input aria-label="Date" className="min-w-0" type="date" value={date}
      onChange={(event) => setDate(event.target.value)}
      onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation(); }} />
    <Button size="sm" type="button" onClick={() => apply(date ? new Date(date).toISOString() : null)}>Apply</Button>
  </div>;
}

export function WorkItemPropertyEditor({ kind, id, actionId, onApplied }: {
  kind: WorkKind; id: string; actionId: string; onApplied?: () => void;
}) {
  const cache = useQueryClient();
  const queryKey = ['work-item-menu', kind, id];
  const snapshot = useQuery({ queryKey, queryFn: () => readWorkItem(kind, id) });
  const update = useMutation({
    mutationFn: ({ changes, expected }: { changes: EditRecord; expected: EditRecord }) =>
      patchWorkItem(kind, id, changes, expected, crypto.randomUUID()),
    onSuccess: (result) => {
      cache.setQueryData(queryKey, result);
      if (result.conflicts.length) return;
      void cache.invalidateQueries({ queryKey: [`${kind}s`] });
      void cache.invalidateQueries({ queryKey: ['activity', kind, id] });
      onApplied?.();
    },
  });

  if (snapshot.isPending) return <p role="status" className="p-2 text-sm">Loading current value…</p>;
  if (snapshot.isError) return <Button variant="ghost" size="sm" onClick={() => void snapshot.refetch()}>Retry loading</Button>;
  const { record, conflicts } = snapshot.data;
  const column = editColumn[actionId];
  const apply: Apply = (changes) => {
    if (update.isPending) return;
    const expected = Object.fromEntries(Object.keys(changes).map((field) => [field, record[field] ?? null]));
    update.mutate({ changes, expected });
  };
  const setValue = (value: Option['value']) => apply({ [column]: value });
  let picker;
  if (actionId === 'set-link') picker = <TaskLinkProperty record={record} apply={apply} />;
  else if (column === 'priority') picker = <OptionList options={PRIORITY_OPTIONS} value={record[column]} apply={setValue} />;
  else if (column === 'status') picker = <OptionList options={statuses[kind]} value={record[column]} apply={setValue} />;
  else if (column === 'estimate') picker = <OptionList options={ESTIMATE_OPTIONS} value={record[column]} apply={setValue} allowClear />;
  else if (column === 'assigned_to' || column === 'project_lead_id' || column === 'member_ids') {
    picker = <StaffProperty column={column} value={record[column]} apply={apply} />;
  } else if (column?.endsWith('_date')) picker = <DateProperty value={record[column]} apply={setValue} />;
  return (
    <div className="min-w-0">
      {conflicts.length > 0 && <p role="alert" className="p-2 text-sm">This property changed. Review the current value and try again.</p>}
      {update.error && <p role="alert" className="p-2 text-sm text-destructive">{update.error.message}</p>}
      <div inert={update.isPending}>{picker}</div>
    </div>
  );
}
