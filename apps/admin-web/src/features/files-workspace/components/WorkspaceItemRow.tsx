'use client';

import { useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Copy, Database, Download, File, FileSpreadsheet, FileText, FolderInput, MoreVertical, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import {
  Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
  Input, SearchableSelect, entityReferenceDragProps, useToast,
} from '@altitutor/ui';
import type { Folder } from '@/features/notes/types';
import { cn } from '@/shared/utils';
import { changeWorkspaceFile, downloadWorkspaceFile, fetchWorkspaceFile, workspaceFileKey, type WorkspaceFileChange, type WorkspaceItem } from '../api/files';
import {
  filesWorkspaceKey, isMovableWorkspaceItemKind, workspaceDatabaseHref, workspaceFileHref,
  workspaceFormResponsesHref, workspaceWorkbookHref, type WorkspaceItemKind,
} from '../constants';
import type { WorkspaceMoveItem } from '../moves';

export const itemPresentation = {
  file: { icon: File, label: 'File', href: workspaceFileHref },
  document: { icon: FileText, label: 'Document', href: (id: string) => `/documents/${encodeURIComponent(id)}` },
  database: { icon: Database, label: 'Database', href: workspaceDatabaseHref },
  workbook: { icon: FileSpreadsheet, label: 'Spreadsheet', href: workspaceWorkbookHref },
  'form-responses': { icon: Database, label: 'Form responses', href: workspaceFormResponsesHref },
} satisfies Record<WorkspaceItemKind, { icon: typeof File; label: string; href: (id: string) => string }>;

export function workspaceContextMenu(open: () => void) {
  return {
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      open();
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        open();
      }
    },
  };
}

export function WorkspaceItemRow({ item, folders, grid, onOpen, onMove, onDragStart }: {
  item: WorkspaceItem;
  folders: Folder[];
  grid: boolean;
  onOpen: (item: WorkspaceItem) => void;
  onMove: (item: WorkspaceMoveItem, destination: string | null) => Promise<boolean>;
  onDragStart: (event: DragEvent<HTMLElement>, item: WorkspaceMoveItem) => void;
}) {
  const cache = useQueryClient();
  const { toast } = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<'move' | 'rename' | 'trash' | null>(null);
  const [name, setName] = useState(item.name);
  const [moving, setMoving] = useState(false);
  const { icon: Icon, label, href } = itemPresentation[item.kind];
  const movableItem = !item.deleted_at && isMovableWorkspaceItemKind(item.kind)
    ? { id: item.id, kind: item.kind, folderId: item.folder_id } : null;
  const detail = useQuery({
    queryKey: workspaceFileKey(item.id),
    queryFn: ({ signal }) => fetchWorkspaceFile(item.id, signal),
    enabled: menuOpen && item.kind === 'file' && !item.deleted_at,
    staleTime: 60_000,
  });
  const change = useMutation({
    mutationFn: (operation: WorkspaceFileChange) => changeWorkspaceFile(item.id, operation),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: filesWorkspaceKey });
      setDialog(null);
    },
    onError: (error) => toast({ title: 'Could not update the file', description: error.message, variant: 'destructive' }),
  });
  const download = useMutation({
    mutationFn: () => downloadWorkspaceFile(item.id),
    onError: (error) => toast({ title: 'Could not download the file', description: error.message, variant: 'destructive' }),
  });

  return (
    <li className={cn('group relative flex min-w-0 items-center rounded-md', grid && 'overflow-hidden border bg-card shadow-sm')}
      {...workspaceContextMenu(() => setMenuOpen(true))}>
      <button type="button" aria-label={item.name}
        className={cn(
          'flex w-full min-w-0 items-center gap-3 rounded-md text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          grid ? 'flex-col items-stretch gap-0' : 'px-3 py-2 pr-11',
        )}
        draggable={!!movableItem}
        onDragStart={movableItem ? (event) => {
          if (movableItem.kind === 'file' || movableItem.kind === 'document') {
            entityReferenceDragProps({ id: item.id, type: item.kind === 'document' ? 'note' : 'workspace-file', label: item.name }).onDragStart(event);
          }
          onDragStart(event, movableItem);
        } : undefined}
        onClick={() => onOpen(item)}>
        <span className={cn('flex shrink-0 items-center justify-center text-muted-foreground',
          grid && 'h-20 border-b bg-muted/40')}>
          <Icon className={grid ? 'size-7' : 'size-4'} />
        </span>
        <span className={cn('flex min-w-0 flex-1 flex-col', grid && 'px-3 py-2.5 pr-11')}>
          <span className="block min-w-0 truncate text-sm font-medium" title={item.name}>{item.name}</span>
          {grid && <span className="truncate text-xs text-muted-foreground">{item.is_agent_skill ? 'Agent skill' : label}</span>}
        </span>
        {!grid && item.is_agent_skill && <Badge variant="secondary" className="shrink-0">Agent skill</Badge>}
        {!grid && item.updated_at && <span className="hidden shrink-0 text-xs text-muted-foreground sm:block">{new Date(item.updated_at).toLocaleDateString()}</span>}
      </button>
      <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className={cn('absolute right-2 size-7 rounded-full',
            grid ? 'bottom-3' : 'top-1/2 -translate-y-1/2')} draggable={false} aria-label={`Actions for ${item.name}`}>
            <MoreVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="[&_[role=menuitem]]:gap-2 [&_svg]:size-4 [&_svg]:shrink-0">
          <DropdownMenuItem onSelect={() => onOpen(item)}><ArrowUpRight />{item.kind === 'file' ? 'Preview file' : 'Open'}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void navigator.clipboard.writeText(new URL(href(item.id), window.location.origin).href)
            .then(() => toast({ title: 'Link copied' }), () => toast({ title: 'Could not copy the link', variant: 'destructive' }))}>
            <Copy />Copy link
          </DropdownMenuItem>
          {item.kind === 'file' && detail.data?.downloadUrl &&
            <DropdownMenuItem disabled={download.isPending} onSelect={() => download.mutate()}><Download />Download</DropdownMenuItem>}
          {movableItem && <>
            <DropdownMenuSeparator />
            {item.kind === 'file' && <DropdownMenuItem onSelect={() => { setName(item.name); setDialog('rename'); }}><Pencil />Rename</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => setDialog('move')}><FolderInput />Move to folder</DropdownMenuItem>
          </>}
          {item.kind === 'file' && (item.deleted_at || (detail.data && !detail.data.hasTeachingLinks)) && <>
            <DropdownMenuSeparator />
            {item.deleted_at
              ? <DropdownMenuItem disabled={change.isPending} onSelect={() => change.mutate({ type: 'restore' })}><RotateCcw />Restore file</DropdownMenuItem>
              : <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDialog('trash')}><Trash2 />Move to trash</DropdownMenuItem>}
          </>}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog && <Dialog open onOpenChange={(open) => { if (!open && !change.isPending && !moving) setDialog(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dialog === 'move' ? 'Move to folder' : dialog === 'rename' ? 'Rename file' : 'Move file to trash'}</DialogTitle>
            <DialogDescription className="break-words">{dialog === 'trash' ? 'You can restore this file from Files trash.' : item.name}</DialogDescription>
          </DialogHeader>
          {dialog === 'move' && movableItem && <SearchableSelect items={folders} value={folders.find(({ id }) => id === item.folder_id) ?? null}
            getItemId={(folder) => folder.id} getItemLabel={(folder) => folder.name} ariaLabel="Destination folder"
            placeholder="Files root" allowClear clearLabel="Files root" disabled={moving} fullWidth
            onValueChange={(folder) => {
              setMoving(true);
              void onMove(movableItem, folder?.id ?? null).then((saved) => {
                if (saved) setDialog(null);
              }).finally(() => setMoving(false));
            }} />}
          {dialog === 'rename' && <form className="space-y-3" onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && name.trim() !== item.name) change.mutate({ type: 'rename', name: name.trim() });
          }}>
            <Input aria-label="File name" value={name} maxLength={255} disabled={change.isPending} onChange={(event) => setName(event.target.value)} />
            <DialogFooter><Button type="submit" disabled={change.isPending || !name.trim() || name.trim() === item.name}>Save name</Button></DialogFooter>
          </form>}
          {dialog === 'trash' && <DialogFooter>
            <Button variant="outline" disabled={change.isPending} onClick={() => setDialog(null)}>Cancel</Button>
            <Button variant="destructive" disabled={change.isPending} onClick={() => change.mutate({ type: 'trash' })}>Move to trash</Button>
          </DialogFooter>}
        </DialogContent>
      </Dialog>}
    </li>
  );
}
