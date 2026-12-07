'use client';

import { Calculator, CalendarDays, CircleCheck, Hash, Link2, List, Type } from 'lucide-react';
import { EntityChipIcon, SearchableSelectInline } from '@altitutor/ui';
import { adminMentionGroupByType } from '@/shared/utils/adminMentionGroups';
import type { DatabaseColumnSettings, DatabaseEntityType, DatabaseFieldType, WorkspaceDatabaseField } from '../contract';

export const databaseFieldLabels: Record<DatabaseFieldType, string> = {
  text: 'Text', number: 'Number', date: 'Date', checkbox: 'Checkbox', select: 'Single select', multiselect: 'Multi select',
  url: 'URL', file: 'File', formula: 'Formula',
};

const simpleIcons = { text: Type, number: Hash, date: CalendarDays, checkbox: CircleCheck, select: List, multiselect: List, url: Link2, formula: Calculator };

const entityLabels: Record<DatabaseEntityType, readonly [string, string]> = {
  student: ['Student', 'Students'], staff: ['Staff member', 'Staff members'], parent: ['Parent', 'Parents'],
  class: ['Class', 'Classes'], session: ['Session', 'Sessions'], subject: ['Subject', 'Subjects'],
  task: ['Task', 'Tasks'], issue: ['Issue', 'Issues'], project: ['Project', 'Projects'], topic: ['Topic', 'Topics'],
  file: ['File', 'Files'], note: ['Document', 'Documents'], invoice: ['Invoice', 'Invoices'],
  email: ['Email', 'Emails'], message: ['Message', 'Messages'], adminShift: ['Admin shift', 'Admin shifts'],
  tutorLog: ['Tutor log', 'Tutor logs'],
};

type ColumnType = { id: string; label: string; settings: DatabaseColumnSettings };
const columnTypes: ColumnType[] = [
  ...Object.entries(databaseFieldLabels).flatMap(([type, label]): ColumnType[] => type === 'file' ? [] : [{
    id: type,
    label,
    settings: {
      fieldType: type as DatabaseFieldType,
      entityType: null,
      options: [],
      formula: type === 'formula' ? {
        operator: 'add', left: { kind: 'constant', value: 0 }, right: { kind: 'constant', value: 0 },
      } : undefined,
    },
  }]),
  ...(Object.keys(adminMentionGroupByType) as DatabaseEntityType[])
    .filter((entityType) => entityType !== 'adminShift' && entityType !== 'tutorLog').flatMap((entityType) =>
    (['entity', 'entities'] as const).map((fieldType, index): ColumnType => ({
      id: `${fieldType}:${entityType}`,
      label: entityLabels[entityType][index] ?? entityType,
      settings: { fieldType, entityType, options: [] },
    }))),
];

export function databaseColumnLabel(field: Pick<WorkspaceDatabaseField, 'type' | 'entityType'>) {
  return field.type === 'entity' || field.type === 'entities'
    ? field.entityType ? entityLabels[field.entityType][field.type === 'entities' ? 1 : 0] : 'Reference'
    : databaseFieldLabels[field.type];
}

export function DatabaseColumnIcon({ type, entityType }: { type: WorkspaceDatabaseField['type']; entityType?: DatabaseEntityType | null }) {
  if (entityType || type === 'file') return <EntityChipIcon entityType={entityType ?? 'file'} />;
  const Icon = type === 'entity' || type === 'entities' ? Link2 : simpleIcons[type];
  return <Icon className="size-3.5 shrink-0" />;
}

export function DatabaseColumnPicker({ changing, onSelect }: {
  changing?: WorkspaceDatabaseField;
  onSelect: (settings: DatabaseColumnSettings, label: string) => void;
}) {
  const available = changing
    ? columnTypes.filter(({ settings }) =>
        !changing.usedByFormula && changing.type !== 'formula'
        && (settings.fieldType !== changing.type || settings.entityType !== (changing.entityType ?? null))
        && (!changing.hasValues || settings.fieldType === 'text'))
    : columnTypes;

  return (
    <SearchableSelectInline
      items={available} value={null} searchPlaceholder="Find a column type" emptyMessage="No compatible column types"
      getItemId={(column) => column.id} getItemLabel={(column) => column.label}
      renderItem={(column) => <span className="flex items-center gap-2"><DatabaseColumnIcon type={column.settings.fieldType}
        entityType={column.settings.entityType} />{column.label}</span>}
      onValueChange={(column) => { if (column) onSelect(column.settings, column.label); }}
    />
  );
}
