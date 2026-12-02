'use client';

import { useState } from 'react';
import { FolderInput, MoreVertical, Pencil, Trash2 } from 'lucide-react';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, SearchableSelect } from '@altitutor/ui';
import { RenameFolderDialog } from '@/features/notes/components/RenameFolderDialog';
import { useDeleteFolder } from '@/features/notes/hooks/useNoteMutations';
import type { Folder } from '@/features/notes/types';
import { canMoveToFolder, type WorkspaceMoveItem } from '../moves';

export function FolderActions({ folder, folders, grid, open, onOpenChange, onMove }: {
  folder: Folder;
  folders: Folder[];
  grid: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMove: (item: WorkspaceMoveItem, destination: string | null) => Promise<boolean>;
}) {
  const [dialog, setDialog] = useState<'rename' | 'move' | null>(null);
  const [moving, setMoving] = useState(false);
  const remove = useDeleteFolder();
  const parent = folders.find(({ id }) => id === folder.parent_id) ?? null;
  const item = { id: folder.id, kind: 'folder', folderId: folder.parent_id } satisfies WorkspaceMoveItem;
  const foldersById = dialog === 'move' ? new Map(folders.map((candidate) => [candidate.id, candidate])) : new Map<string, Folder>();

  return (
    <>
      <DropdownMenu open={open} onOpenChange={onOpenChange} modal={false}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="absolute bottom-3 right-2 size-7 rounded-full data-[layout=list]:bottom-auto data-[layout=list]:top-1/2 data-[layout=list]:-translate-y-1/2"
            data-layout={grid ? 'grid' : 'list'} draggable={false} aria-label={`Actions for ${folder.name}`}>
            <MoreVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="[&_[role=menuitem]]:gap-2 [&_svg]:size-4 [&_svg]:shrink-0">
          <DropdownMenuItem onSelect={() => setDialog('rename')}><Pencil />Rename folder</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog('move')}><FolderInput />Move folder</DropdownMenuItem>
          <DropdownMenuItem className="text-destructive focus:text-destructive" disabled={remove.isPending} onSelect={() => {
            if (window.confirm(`Delete empty folder ${folder.name}?`)) remove.mutate(folder.id);
          }}><Trash2 />Delete empty folder</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === 'rename' && <RenameFolderDialog isOpen folder={{ ...folder, children: [], notes: [] }} onClose={() => setDialog(null)} />}
      {dialog === 'move' && <Dialog open onOpenChange={(open) => { if (!open && !moving) setDialog(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Move folder</DialogTitle>
            <DialogDescription>Choose a destination for {folder.name}.</DialogDescription>
          </DialogHeader>
          <SearchableSelect items={folders.filter((candidate) => candidate.id === parent?.id || canMoveToFolder(item, candidate.id, foldersById))}
            value={parent} getItemId={(item) => item.id}
            getItemLabel={(item) => item.name} ariaLabel="Destination folder" placeholder="Files root" allowClear clearLabel="Files root"
            disabled={moving} fullWidth onValueChange={(next) => {
              setMoving(true);
              void onMove(item, next?.id ?? null).then((saved) => {
                if (saved) setDialog(null);
              }).finally(() => setMoving(false));
            }} />
        </DialogContent>
      </Dialog>}
    </>
  );
}
