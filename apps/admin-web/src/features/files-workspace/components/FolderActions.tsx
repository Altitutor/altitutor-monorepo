'use client';

import { useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, SearchableSelect } from '@altitutor/ui';
import { RenameFolderDialog } from '@/features/notes/components/RenameFolderDialog';
import { useDeleteFolder, useUpdateFolder } from '@/features/notes/hooks/useNoteMutations';
import type { Folder } from '@/features/notes/types';

export function FolderActions({ folder, folders }: { folder: Folder; folders: Folder[] }) {
  const [dialog, setDialog] = useState<'rename' | 'move' | null>(null);
  const move = useUpdateFolder();
  const remove = useDeleteFolder();
  const parent = folders.find(({ id }) => id === folder.parent_id) ?? null;

  function possibleParents() {
    const foldersById = new Map(folders.map((item) => [item.id, item]));
    return folders.filter((candidate) => {
      const visited = new Set<string>();
      let current: Folder | undefined = candidate;
      while (current) {
        if (current.id === folder.id || visited.has(current.id)) return false;
        visited.add(current.id);
        current = current.parent_id ? foldersById.get(current.parent_id) : undefined;
      }
      return true;
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label={`Folder options for ${folder.name}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setDialog('rename')}>Rename folder</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog('move')}>Move folder</DropdownMenuItem>
          <DropdownMenuItem disabled={remove.isPending} onSelect={() => {
            if (window.confirm(`Delete empty folder ${folder.name}?`)) remove.mutate(folder.id);
          }}>Delete empty folder</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === 'rename' && <RenameFolderDialog isOpen folder={{ ...folder, children: [], notes: [] }} onClose={() => setDialog(null)} />}
      {dialog === 'move' && <Dialog open onOpenChange={(open) => { if (!open && !move.isPending) setDialog(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Move folder</DialogTitle>
            <DialogDescription>Choose a destination for {folder.name}.</DialogDescription>
          </DialogHeader>
          <SearchableSelect items={possibleParents()} value={parent} getItemId={(item) => item.id}
            getItemLabel={(item) => item.name} ariaLabel="Destination folder" placeholder="Files root" allowClear clearLabel="Files root"
            disabled={move.isPending} fullWidth onValueChange={(next) => move.mutate(
              { id: folder.id, updates: { parent_id: next?.id ?? null } },
              { onSuccess: () => setDialog(null) },
            )} />
        </DialogContent>
      </Dialog>}
    </>
  );
}
