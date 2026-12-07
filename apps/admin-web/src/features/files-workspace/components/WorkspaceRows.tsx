'use client';

import { useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Folder as FolderIcon } from 'lucide-react';
import { Button } from '@altitutor/ui';
import type { Folder } from '@/features/notes/types';
import { foldersApi } from '@/features/notes/api/folders';
import { foldersKeys } from '@/features/notes/api/queryKeys';
import { requestPane } from '@/shared/components/pane-workspace/pane-routing';
import { cn } from '@/shared/utils';
import { listWorkspaceItems, workspacePageSize, type WorkspaceItem } from '../api/files';
import {
  workspaceDateGroup, workspaceDateGroups, type WorkspaceFilters, type WorkspaceGroup, type WorkspaceSort,
} from '../catalog';
import { filesWorkspaceKey, workspaceFolderHref } from '../constants';
import type { WorkspaceDrag } from '../hooks/useWorkspaceDrag';
import type { WorkspaceMoveItem } from '../moves';
import { FolderActions } from './FolderActions';
import { itemPresentation, WorkspaceItemRow } from './WorkspaceItemRow';
import { useWorkspaceRowMenu } from './WorkspaceRowMenu';
import { WorkspaceRowProperties } from './WorkspaceRowProperties';
import { WorkspaceInlineName } from './WorkspaceInlineName';

export type WorkspaceLayout = 'list' | 'grid';
type Interaction = {
  onOpen: (item: WorkspaceItem) => void;
  onMove: (item: WorkspaceMoveItem, destination: string | null) => Promise<boolean>;
  drag: WorkspaceDrag;
};
const itemNameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
type WorkspaceListingSettings = { sort: WorkspaceSort; group: WorkspaceGroup | null; filters: WorkspaceFilters; visible: string[] };
type CatalogEntry = { kind: 'folder'; folder: Folder } | { kind: 'item'; item: WorkspaceItem };
const groupOrder = ['Folder', ...Object.values(itemPresentation).map(({ label }) => label)];

function FolderRow({ folder, folders, layout, settings, interactions, ancestors }: {
  folder: Folder;
  folders: Folder[];
  layout: WorkspaceLayout;
  settings: WorkspaceListingSettings;
  interactions: Interaction;
  ancestors: ReadonlySet<string>;
}) {
  const [{ expanded, opened }, setExpansion] = useState({ expanded: false, opened: false });
  const [renaming, setRenaming] = useState(false);
  const cache = useQueryClient();
  const contentsId = useId();
  const { menu, setMenu, contextProps } = useWorkspaceRowMenu();
  const grid = layout === 'grid';
  const { drag, onMove } = interactions;
  const hoverTarget = drag.target === folder.id;
  const active = !folder.deleted_at;
  const destination = workspaceFolderHref(folder.id);

  useEffect(() => {
    if (grid || !active || !hoverTarget || expanded) return;
    const timer = window.setTimeout(() => setExpansion({ expanded: true, opened: true }), 650);
    return () => window.clearTimeout(timer);
  }, [active, expanded, grid, hoverTarget]);

  const content = <>
    <span className={cn('flex shrink-0 items-center justify-center text-muted-foreground', grid && 'h-24 border-b bg-muted/40')}>
      <FolderIcon className={grid ? 'size-7' : 'size-4'} />
    </span>
    <span className={cn('min-w-0 flex-1', grid && 'px-3 py-2.5')}>
      {settings.visible.includes('name') && <span className="block truncate" title={folder.name}>{folder.name}</span>}
      {grid && <span className="block text-xs font-normal text-muted-foreground" aria-hidden>Folder</span>}
      {grid && <WorkspaceRowProperties createdAt={folder.created_at} updatedAt={folder.updated_at} visible={settings.visible} grid />}
    </span>
    {!grid && <WorkspaceRowProperties createdAt={folder.created_at} updatedAt={folder.updated_at} visible={settings.visible} grid={false} />}
  </>;
  const linkClass = cn(
    'flex min-w-0 flex-1 rounded-md text-sm font-medium focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
    grid ? 'flex-col' : 'items-center gap-3 py-2 pr-1',
  );

  return (
    <li className="min-w-0">
      <div className={cn(
        'group/file-row relative flex min-w-0 items-center rounded-md hover:bg-muted data-[drop-active=true]:bg-muted data-[drop-active=true]:ring-2 data-[drop-active=true]:ring-inset data-[drop-active=true]:ring-primary/60',
        grid ? 'overflow-hidden border bg-card shadow-sm' : 'gap-1 px-2',
      )}
        {...(active && drag.dropProps(folder.id))}
        {...contextProps}>
        {!grid && active && <Button type="button" size="icon" variant="ghost" className="size-7 shrink-0"
          aria-expanded={expanded} aria-controls={contentsId}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${folder.name}`}
          onClick={() => setExpansion((current) => ({ expanded: !current.expanded, opened: true }))}>
          <ChevronDown className={cn('size-4 transition-transform duration-200 motion-reduce:transition-none', !expanded && '-rotate-90')} />
        </Button>}
        {renaming ? <WorkspaceInlineName name={folder.name} maxLength={160} onClose={() => setRenaming(false)} onSave={async (name) => {
          await foldersApi.update(folder.id, { name }, folder.admin_revision);
          await cache.invalidateQueries({ queryKey: foldersKeys.all });
        }} /> : active ? <Link href={destination} aria-label={folder.name} className={linkClass}
          onNavigate={(event) => { if (requestPane('navigate', destination, 'primary')) event.preventDefault(); }}
          draggable onDragStart={(event) => drag.startDrag(event, { id: folder.id, kind: 'folder', folderId: folder.parent_id })}>
          {content}
        </Link> : <div className={linkClass}>{content}</div>}
        {!renaming && <FolderActions folder={folder} folders={folders} grid={grid} rowMenu={{ menu, setMenu }}
          onMove={onMove} onRename={() => setRenaming(true)} />}
      </div>
      {!grid && active && <div id={contentsId} className={cn(
        'grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none',
        expanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
      )}>
        <div className="min-h-0 overflow-hidden" inert={!expanded}>
          {opened && <div className="ml-6 border-l pl-2">
            <WorkspaceRows folderId={folder.id} folders={folders} layout="list" settings={settings} search="" trash={false}
              interactions={interactions} ancestors={new Set([...ancestors, folder.id])} />
          </div>}
        </div>
      </div>}
    </li>
  );
}

export function WorkspaceRows({
  folderId, folders, retiredFolders = [], layout, settings, search, trash, interactions, revealId, ancestors = new Set(),
}: {
  folderId: string | null;
  folders: Folder[];
  retiredFolders?: Folder[];
  layout: WorkspaceLayout;
  settings: WorkspaceListingSettings;
  search: string;
  trash: boolean;
  interactions: Interaction;
  revealId?: string | null;
  ancestors?: ReadonlySet<string>;
}) {
  const { sort, group, filters, visible } = settings;
  const rows = useInfiniteQuery({
    queryKey: [...filesWorkspaceKey, 'items', folderId, search, trash, sort, filters],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => listWorkspaceItems({ folderId, search, trash, sort, filters, offset: pageParam }, signal),
    getNextPageParam: (page, _pages, offset) => page.length === workspacePageSize ? offset + workspacePageSize : undefined,
  });
  const reveal = useQuery({
    queryKey: [...filesWorkspaceKey, 'reveal', folderId, trash, revealId],
    enabled: !!revealId && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(revealId),
    queryFn: ({ signal }) => listWorkspaceItems({
      folderId, trash, sort, search: '', offset: 0, exactFileId: revealId ?? undefined,
    }, signal),
  });
  const entries = rows.data?.pages.flat() ?? [];
  const revealed = reveal.data?.[0];
  if (revealed && !entries.some((item) => item.kind === 'file' && item.id === revealed.id)) entries.unshift(revealed);
  const searchText = search.toLowerCase();
  const canShowFolders = (!filters.kinds.length || filters.kinds.includes('folder'))
    && (filters.includeUnlinked || (!filters.includeLinked && !filters.topicIds.length));
  const folderRows = canShowFolders ? (trash ? retiredFolders : folders).filter((folder) =>
    (trash || !ancestors.has(folder.id))
    && (trash || (searchText && !folderId) || folder.parent_id === folderId)
    && (!searchText || folder.name.toLowerCase().includes(searchText)),
  ) : [];
  folderRows.sort((a, b) => {
    const left = a[sort.field];
    const right = b[sort.field];
    if (left == null || right == null) return left == null ? Number(right != null) : -1;
    const comparison = sort.field === 'name' ? itemNameOrder.compare(left, right) : Date.parse(left) - Date.parse(right);
    return sort.direction === 'asc' ? comparison : -comparison;
  });
  // The catalog already arrives in stable server order across pages.
  const sections = new Map<string, CatalogEntry[]>();
  const allRows: CatalogEntry[] = [
    ...folderRows.map((folder) => ({ kind: 'folder' as const, folder })),
    ...entries.map((item) => ({ kind: 'item' as const, item })),
  ];
  for (const entry of allRows) {
    const kindLabel = entry.kind === 'folder' ? 'Folder' : itemPresentation[entry.item.kind].label;
    const row = entry.kind === 'folder' ? entry.folder : entry.item;
    const label = group === 'kind' ? kindLabel : group ? workspaceDateGroup(row[group]) : '';
    const section = sections.get(label) ?? [];
    section.push(entry);
    sections.set(label, section);
  }
  const labels = group === 'kind' ? groupOrder : group ? workspaceDateGroups : [''];
  const grid = layout === 'grid';
  function renderSection(label: string) {
    const list = sections.get(label) ?? [];
    if (group && !list.length) return null;
    return <section key={label} className={group ? 'mb-4' : undefined}>
      {group && <h3 className="px-2 py-2 text-xs font-medium text-muted-foreground">{label}</h3>}
      <ul aria-label={group ? label : grid ? 'Files grid' : 'Files list'}
        className={grid ? 'grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-3' : 'space-y-0.5'}>
        {list.map((entry) => entry.kind === 'folder'
          ? <FolderRow key={`folder:${entry.folder.id}`} folder={entry.folder} {...{ folders, layout, settings, interactions, ancestors }} />
          : <WorkspaceItemRow key={`${entry.item.kind}:${entry.item.id}`} item={entry.item} {...{ folders, grid, visible }}
              revealed={entry.item.kind === 'file' && entry.item.id === revealId}
              onOpen={interactions.onOpen} onMove={interactions.onMove} onDragStart={interactions.drag.startDrag} />)}
      </ul>
    </section>;
  }
  return (
    <>
      {labels.map(renderSection)}
      {rows.isPending && <p role="status" className="p-3 text-sm text-muted-foreground">Loading files…</p>}
      {rows.isError && <div className="flex items-center gap-3 p-3"><p role="alert" className="text-sm text-destructive">Could not load files.</p>
        <Button size="sm" variant="outline" onClick={() => void rows.refetch()}>Retry</Button></div>}
      {!rows.isPending && !rows.isError && !entries.length && !folderRows.length && (
        <p className="p-3 text-sm text-muted-foreground">{search || filters.kinds.length || filters.topicIds.length || filters.includeUnlinked || filters.includeLinked
          ? 'No matching files.' : trash ? 'No deleted files.' : 'This folder is empty.'}</p>
      )}
      {rows.hasNextPage && <Button className="mt-3" variant="ghost" onClick={() => void rows.fetchNextPage()} disabled={rows.isFetchingNextPage}>Load more</Button>}
    </>
  );
}
