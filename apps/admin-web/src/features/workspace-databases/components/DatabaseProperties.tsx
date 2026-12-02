'use client';

import { format } from 'date-fns';
import { Button, EntityChip, SearchableSelect } from '@altitutor/ui';
import { Pencil } from 'lucide-react';
import { useFolders } from '@/features/notes/api/queries';
import { EntitySidebarSection } from '@/shared/components/EntitySidebarCard';
import { openEntityReference } from '@/shared/utils/entityReference';
import type { WorkspaceDatabase } from '../contract';
import { InlineDatabaseName } from './InlineDatabaseName';

export function DatabaseProperties({ database, disabled, renameRevision, onStartRename, onEndRename, onRename, onMove }: {
  database: WorkspaceDatabase;
  disabled: boolean;
  renameRevision?: number;
  onStartRename: () => void;
  onEndRename: () => void;
  onRename: (name: string, revision: number) => void;
  onMove: (folderId: string | null) => void;
}) {
  const { data: folders = [] } = useFolders();
  const folder = folders.find(({ id }) => id === database.folderId) ?? null;
  const creator = database.createdBy;
  const metadata = [
    { label: 'Type', value: 'Database' },
    { label: 'Created', value: format(new Date(database.createdAt), 'd MMM yyyy, h:mm a') },
    { label: 'Updated', value: format(new Date(database.updatedAt), 'd MMM yyyy, h:mm a') },
    { label: 'Created by', value: creator
      ? <EntityChip entityType="staff" entityId={creator.id} label={creator.label}
          onClick={() => openEntityReference('staff', creator.id)} />
      : '—' },
  ];

  return (
    <div className="p-4">
      <EntitySidebarSection title="Properties">
        <dl className="space-y-2 pt-1 text-sm [&>div]:grid [&>div]:grid-cols-[6rem_minmax(0,1fr)] [&>div]:items-center [&>div]:gap-3 [&_dt]:text-muted-foreground">
          <div>
            <dt>Name</dt>
            <dd className="min-w-0">
              {renameRevision !== undefined
                ? <InlineDatabaseName name={database.name} label="Database name" onClose={onEndRename}
                    onSave={(name) => onRename(name, renameRevision)} />
                : <Button type="button" variant="ghost" size="sm" className="h-7 max-w-full justify-start gap-2 px-1.5"
                    aria-label="Edit database name" disabled={disabled} onClick={onStartRename}>
                    <span className="truncate">{database.name}</span><Pencil className="size-3 shrink-0 text-muted-foreground" />
                  </Button>}
            </dd>
          </div>
          <div>
            <dt>Folder</dt>
            <dd className="min-w-0">
              <SearchableSelect items={folders} value={folder} getItemId={(item) => item.id} getItemLabel={(item) => item.name}
                ariaLabel="Database folder" placeholder="Files" allowClear clearLabel="Files" fullWidth disabled={disabled}
                onValueChange={(next) => onMove(next?.id ?? null)} />
            </dd>
          </div>
          {metadata.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd className="min-w-0 break-words">{value}</dd></div>)}
        </dl>
      </EntitySidebarSection>
    </div>
  );
}
