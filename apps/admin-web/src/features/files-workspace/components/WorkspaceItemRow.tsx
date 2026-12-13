'use client';

import { useEffect, useRef, useState, type DragEvent } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, ClipboardList, Copy, Database, Download, File, FileSpreadsheet, FileText, Link2, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import {
  Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
  DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
  entityReferenceDragProps, useToast,
} from '@altitutor/ui';
import type { Folder } from '@/features/notes/types';
import { cn } from '@/shared/utils';
import { type WorkspaceItem } from '../api/files';
import { changeCatalogTrash, downloadCatalogItem, renameCatalogItem } from '../api/catalog-actions';
import { canPreviewWorkspaceImage } from '../catalog';
import {
  filesWorkspaceKey, isMovableWorkspaceItemKind, workspaceDatabaseHref, workspaceFileHref,
  workspaceFormHref, workspaceFormResponsesHref, workspaceWorkbookHref, type WorkspaceItemKind,
} from '../constants';
import type { WorkspaceMoveItem } from '../moves';
import { copyWorkspaceLink, useWorkspaceRowMenu, WorkspaceRowMenu } from './WorkspaceRowMenu';
import { WorkspaceRowProperties } from './WorkspaceRowProperties';
import { WorkspaceInlineName } from './WorkspaceInlineName';
import { WorkspaceMoveMenu } from './WorkspaceMoveMenu';

export const itemPresentation = {
  file: { icon: File, label: 'File', href: workspaceFileHref },
  document: { icon: FileText, label: 'Document', href: (id: string) => `/documents/${encodeURIComponent(id)}` },
  database: { icon: Database, label: 'Database', href: workspaceDatabaseHref },
  workbook: { icon: FileSpreadsheet, label: 'Spreadsheet', href: workspaceWorkbookHref },
  form: { icon: ClipboardList, label: 'Form', href: workspaceFormHref },
} satisfies Record<WorkspaceItemKind, { icon: typeof File; label: string; href: (id: string) => string }>;

export function WorkspaceItemRow({ item, folders, grid, visible, revealed, onOpen, onMove, onDragStart }: {
  item: WorkspaceItem;
  folders: Folder[];
  grid: boolean;
  visible: string[];
  revealed?: boolean;
  onOpen: (item: WorkspaceItem) => void;
  onMove: (item: WorkspaceMoveItem, destination: string | null) => Promise<boolean>;
  onDragStart: (event: DragEvent<HTMLElement>, item: WorkspaceMoveItem) => void;
}) {
  const cache = useQueryClient();
  const { toast } = useToast();
  const { menu, setMenu, contextProps } = useWorkspaceRowMenu();
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const { icon: Icon, label, href } = itemPresentation[item.kind];
  const movableItem = !item.deleted_at && isMovableWorkspaceItemKind(item.kind)
    ? { id: item.id, kind: item.kind, folderId: item.folder_id } : null;
  const canDownload = !item.deleted_at && (item.kind !== 'file' || item.has_stored_asset);
  const showImage = item.kind === 'file' && canDownload && grid && !previewFailed
    && canPreviewWorkspaceImage(item.mimetype, item.size_bytes);
  useEffect(() => {
    if (revealed) row.current?.scrollIntoView({ block: 'nearest' });
  }, [revealed]);
  const copyLink = () => void copyWorkspaceLink(href(item.id)).then(
    () => toast({ title: 'Link copied' }),
    () => toast({ title: 'Could not copy the link', variant: 'destructive' }),
  );
  const change = useMutation({
    mutationFn: (operation: 'trash' | 'restore') => changeCatalogTrash(item, operation),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: filesWorkspaceKey });
      setConfirmTrash(false);
    },
    onError: (error) => toast({ title: `Could not update the ${label.toLowerCase()}`, description: error.message, variant: 'destructive' }),
  });
  const download = useMutation({
    mutationFn: () => downloadCatalogItem(item),
    onError: (error) => toast({ title: 'Could not download the file', description: error.message, variant: 'destructive' }),
  });

  return (
    <li ref={row} data-files-revealed={revealed || undefined}
      className={cn('group/file-row relative flex min-w-0 items-stretch rounded-md', grid && 'overflow-hidden border bg-card shadow-sm',
        revealed && 'bg-muted ring-2 ring-inset ring-primary/60')}
      {...contextProps}>
      {renaming ? <WorkspaceInlineName name={item.name} maxLength={item.kind === 'file' ? 255 : 160}
        onClose={() => setRenaming(false)} onSave={async (name) => {
          await renameCatalogItem(item, name);
          await cache.invalidateQueries({ queryKey: filesWorkspaceKey });
        }} /> : <button type="button" aria-label={item.name}
        className={cn(
          'flex w-full min-w-0 items-center gap-3 rounded-md text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          grid ? 'flex-col items-stretch gap-0' : 'px-3 py-2',
        )}
        draggable={!!movableItem}
        onDragStart={movableItem ? (event) => {
          if (movableItem.kind === 'file' || movableItem.kind === 'document') {
            entityReferenceDragProps({ id: item.id, type: item.kind === 'document' ? 'note' : 'workspace-file', label: item.name }).onDragStart(event);
          }
          onDragStart(event, movableItem);
        } : undefined}
        onClick={() => onOpen(item)}>
        <span className={cn('relative flex shrink-0 items-center justify-center text-muted-foreground',
          grid && 'h-24 overflow-hidden border-b bg-muted/40')}>
          {showImage ? <Image alt="" src={`/api/files-workspace/${item.id}/thumbnail`} fill unoptimized loading="lazy" draggable={false}
            className="object-cover" sizes="(min-width: 768px) 240px, 50vw" onError={() => setPreviewFailed(true)} />
            : <Icon className={grid ? 'size-7' : 'size-4'} />}
        </span>
        <span className={cn('flex min-w-0 flex-1 flex-col', grid && 'px-3 py-2.5')}>
          {visible.includes('name') && <span className="block min-w-0 truncate text-sm font-medium" title={item.name}>{item.name}</span>}
          {grid && <span className="truncate text-xs text-muted-foreground">{item.is_agent_skill ? 'Agent skill' : label}</span>}
          {grid && <WorkspaceRowProperties createdAt={item.created_at} updatedAt={item.updated_at} topics={item.topics} {...{ visible, grid }} />}
        </span>
        {!grid && item.is_agent_skill && <Badge variant="secondary" className="shrink-0">Agent skill</Badge>}
        {!grid && <WorkspaceRowProperties createdAt={item.created_at} updatedAt={item.updated_at} topics={item.topics} {...{ visible, grid }} />}
      </button>}
      {!renaming && <WorkspaceRowMenu name={item.name} {...{ grid, menu, setMenu }} onCopy={copyLink}
        onDownload={canDownload ? () => download.mutate() : undefined} downloading={download.isPending}>
          {(!item.deleted_at || item.kind === 'file') &&
            <DropdownMenuItem onSelect={() => onOpen(item)}><ArrowUpRight />{item.kind === 'file' ? 'Preview file' : 'Open'}</DropdownMenuItem>}
          {item.kind === 'form' && <DropdownMenuItem asChild>
            <Link href={workspaceFormResponsesHref(item.id)}><Database />Responses</Link>
          </DropdownMenuItem>}
          <DropdownMenuItem onSelect={copyLink}><Copy />Copy link</DropdownMenuItem>
          {canDownload && <DropdownMenuItem disabled={download.isPending} onSelect={() => download.mutate()}><Download />Download</DropdownMenuItem>}
          <WorkspaceShowInTopic topics={item.topics} />
          {movableItem && <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => { setMenu(null); setRenaming(true); }}><Pencil />Rename</DropdownMenuItem>
            <WorkspaceMoveMenu item={movableItem} folders={folders} onMove={onMove} onClose={() => setMenu(null)} />
          </>}
          <DropdownMenuSeparator />
          {item.deleted_at
            ? <DropdownMenuItem disabled={change.isPending} onSelect={() => change.mutate('restore')}><RotateCcw />Restore {label.toLowerCase()}</DropdownMenuItem>
            : <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={change.isPending} onSelect={() => {
              if (item.can_trash) setConfirmTrash(true);
              else toast({ title: 'This file is a teaching resource', description: 'Remove its teaching links before deleting it.' });
            }}><Trash2 />Delete {label.toLowerCase()}</DropdownMenuItem>}
      </WorkspaceRowMenu>}
      {confirmTrash && <Dialog open onOpenChange={(open) => { if (!open && !change.isPending) setConfirmTrash(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {label.toLowerCase()}</DialogTitle>
            <DialogDescription className="break-words">{item.kind === 'form'
                ? 'This archives the form and stops collection. Staff can still open its historical responses.'
                : 'You can restore this item from Files.'}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={change.isPending} onClick={() => setConfirmTrash(false)}>Cancel</Button>
            <Button variant="destructive" disabled={change.isPending} onClick={() => change.mutate('trash')}>Delete {label.toLowerCase()}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    </li>
  );
}

export function WorkspaceShowInTopic({ topics }: { topics: { id: string; name: string; subjectId?: string }[] }) {
  if (!topics.length) return null;
  const href = ({ id, subjectId }: typeof topics[number]) => subjectId
    ? `/subjects/${subjectId}/topics/${id}#topic-files` : `/topics/${id}#topic-files`;
  if (topics.length === 1) return <DropdownMenuItem asChild><Link href={href(topics[0]!)}><Link2 />Show in topic</Link></DropdownMenuItem>;
  return <DropdownMenuSub>
    <DropdownMenuSubTrigger className="gap-2"><Link2 />Show in topic</DropdownMenuSubTrigger>
    <DropdownMenuSubContent>
      {topics.map((topic) => <DropdownMenuItem key={topic.id} asChild><Link href={href(topic)}>{topic.name}</Link></DropdownMenuItem>)}
    </DropdownMenuSubContent>
  </DropdownMenuSub>;
}
