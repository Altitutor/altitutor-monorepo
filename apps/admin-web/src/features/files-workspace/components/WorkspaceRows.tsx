'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Folder as FolderIcon } from 'lucide-react';
import { Button } from '@altitutor/ui';
import type { Folder } from '@/features/notes/types';
import { cn } from '@/shared/utils';
import { listWorkspaceItems, workspacePageSize, type WorkspaceItem, type WorkspaceSort } from '../api/files';
import { filesWorkspaceKey, workspaceFolderHref } from '../constants';
import type { WorkspaceDrag } from '../hooks/useWorkspaceDrag';
import type { WorkspaceMoveItem } from '../moves';
import { FolderActions } from './FolderActions';
import { WorkspaceItemRow } from './WorkspaceItemRow';
import { useWorkspaceRowMenu } from './WorkspaceRowMenu';

export type WorkspaceLayout = 'list' | 'grid';
type Interaction = {
  onOpen: (item: WorkspaceItem) => void;
  onMove: (item: WorkspaceMoveItem, destination: string | null) => Promise<boolean>;
  drag: WorkspaceDrag;
};
const itemNameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function FolderRow({ folder, folders, layout, sort, interactions, ancestors }: {
  folder: Folder;
  folders: Folder[];
  layout: WorkspaceLayout;
  sort: WorkspaceSort;
  interactions: Interaction;
  ancestors: ReadonlySet<string>;
}) {
  const [expanded, setExpanded] = useState(false);
  const { menu, setMenu, contextProps } = useWorkspaceRowMenu();
  const grid = layout === 'grid';
  const { drag, onMove } = interactions;
  const hoverTarget = drag.target === folder.id;

  useEffect(() => {
    if (grid || !hoverTarget || expanded) return;
    const timer = window.setTimeout(() => setExpanded(true), 650);
    return () => window.clearTimeout(timer);
  }, [expanded, grid, hoverTarget]);

  return (
    <li className="min-w-0">
      <div className={cn(
        'relative flex min-w-0 items-center rounded-md hover:bg-muted data-[drop-active=true]:bg-muted data-[drop-active=true]:ring-2 data-[drop-active=true]:ring-inset data-[drop-active=true]:ring-primary/60',
        grid ? 'overflow-hidden border bg-card shadow-sm' : 'gap-1 px-2',
      )}
        {...drag.dropProps(folder.id)}
        {...contextProps}>
        {!grid && <Button type="button" size="icon" variant="ghost" className="size-7 shrink-0" aria-expanded={expanded}
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${folder.name}`} onClick={() => setExpanded(!expanded)}>
          {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        </Button>}
        <Link href={workspaceFolderHref(folder.id)} className={cn(
          'flex min-w-0 flex-1 rounded-md text-sm font-medium focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          grid ? 'flex-col' : 'items-center gap-3 py-2 pr-10',
        )}
          draggable onDragStart={(event) => drag.startDrag(event, { id: folder.id, kind: 'folder', folderId: folder.parent_id })}>
          <span className={cn('flex shrink-0 items-center justify-center text-muted-foreground', grid && 'h-20 border-b bg-muted/40')}>
            <FolderIcon className={grid ? 'size-7' : 'size-4'} />
          </span>
          <span className={cn('min-w-0', grid && 'px-3 py-2.5 pr-11')}>
            <span className="block truncate" title={folder.name}>{folder.name}</span>
            {grid && <span className="block text-xs font-normal text-muted-foreground" aria-hidden>Folder</span>}
          </span>
        </Link>
        <FolderActions folder={folder} folders={folders} grid={grid} rowMenu={{ menu, setMenu }} onMove={onMove} />
      </div>
      {expanded && !grid && <div className="ml-6 border-l pl-2">
        <WorkspaceRows folderId={folder.id} folders={folders} layout="list" sort={sort} search="" trash={false}
          interactions={interactions} ancestors={new Set([...ancestors, folder.id])} />
      </div>}
    </li>
  );
}

export function WorkspaceRows({
  folderId, folders, layout, sort, search, trash, interactions, ancestors = new Set(),
}: {
  folderId: string | null;
  folders: Folder[];
  layout: WorkspaceLayout;
  sort: WorkspaceSort;
  search: string;
  trash: boolean;
  interactions: Interaction;
  ancestors?: ReadonlySet<string>;
}) {
  const rows = useInfiniteQuery({
    queryKey: [...filesWorkspaceKey, 'items', folderId, search, trash, sort],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => listWorkspaceItems({ folderId, search, trash, sort, offset: pageParam }, signal),
    getNextPageParam: (page, _pages, offset) => page.length === workspacePageSize ? offset + workspacePageSize : undefined,
  });
  const entries = rows.data?.pages.flat() ?? [];
  const searchText = search.toLowerCase();
  const folderRows = trash ? [] : folders.filter((folder) => !ancestors.has(folder.id) &&
    (searchText && !folderId ? folder.name.toLowerCase().includes(searchText) :
      folder.parent_id === folderId && (!searchText || folder.name.toLowerCase().includes(searchText))))
    .sort((a, b) => {
      const compare = sort.field === 'updated_at' ? a.updated_at.localeCompare(b.updated_at) : itemNameOrder.compare(a.name, b.name);
      return sort.direction === 'asc' ? compare : -compare;
    });
  return (
    <>
      <ul aria-label={layout === 'grid' ? 'Files grid' : 'Files list'}
        className={layout === 'grid' ? 'grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,12rem),1fr))] gap-3' : 'space-y-0.5'}>
        {folderRows.map((folder) => <FolderRow key={folder.id} {...{ folder, folders, layout, sort, interactions, ancestors }} />)}
        {entries.map((item) => <WorkspaceItemRow key={`${item.kind}:${item.id}`} item={item} folders={folders} grid={layout === 'grid'}
          onOpen={interactions.onOpen} onMove={interactions.onMove} onDragStart={interactions.drag.startDrag} />)}
      </ul>
      {rows.isPending && <p role="status" className="p-3 text-sm text-muted-foreground">Loading files…</p>}
      {rows.isError && <div className="flex items-center gap-3 p-3"><p role="alert" className="text-sm text-destructive">Could not load files.</p>
        <Button size="sm" variant="outline" onClick={() => void rows.refetch()}>Retry</Button></div>}
      {!rows.isPending && !rows.isError && !entries.length && !folderRows.length && (
        <p className="p-3 text-sm text-muted-foreground">{trash ? 'Trash is empty.' : search ? 'No matching files.' : 'This folder is empty.'}</p>
      )}
      {rows.hasNextPage && <Button className="mt-3" variant="ghost" onClick={() => void rows.fetchNextPage()} disabled={rows.isFetchingNextPage}>Load more</Button>}
    </>
  );
}
