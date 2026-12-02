'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, FolderInput, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DropdownMenuItem, DropdownMenuSeparator, SearchableSelect, useToast } from '@altitutor/ui';
import { restoreBusinessRecord } from '@/features/deleted-records/api';
import { foldersKeys } from '@/features/notes/api/queryKeys';
import { RenameFolderDialog } from '@/features/notes/components/RenameFolderDialog';
import type { Folder } from '@/features/notes/types';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { filesWorkspaceKey, workspaceFolderHref } from '../constants';
import { canMoveToFolder, type WorkspaceMoveItem } from '../moves';
import { copyWorkspaceLink, useWorkspaceRowMenu, WorkspaceRowMenu } from './WorkspaceRowMenu';

export function FolderActions({ folder, folders, grid, rowMenu, onMove }: {
  folder: Folder;
  folders: Folder[];
  grid: boolean;
  rowMenu: Pick<ReturnType<typeof useWorkspaceRowMenu>, 'menu' | 'setMenu'>;
  onMove: (item: WorkspaceMoveItem, destination: string | null) => Promise<boolean>;
}) {
  const [dialog, setDialog] = useState<'rename' | 'move' | 'trash' | null>(null);
  const [moving, setMoving] = useState(false);
  const cache = useQueryClient();
  const { toast } = useToast();
  const change = useMutation({
    mutationFn: async (type: 'trash' | 'restore') => {
      if (type === 'restore') return restoreBusinessRecord({ kind: 'folder', id: folder.id });
      const { error } = await getSupabaseClient().rpc('retire_business_record', { p_kind: 'folder', p_id: folder.id });
      if (error) throw new Error(error.message);
    },
    onSuccess: async () => {
      await Promise.all([cache.invalidateQueries({ queryKey: foldersKeys.all }), cache.invalidateQueries({ queryKey: filesWorkspaceKey })]);
      setDialog(null);
    },
    onError: (error) => toast({ title: 'Could not update the folder', description: error.message, variant: 'destructive' }),
  });
  const parent = folders.find(({ id }) => id === folder.parent_id) ?? null;
  const item = { id: folder.id, kind: 'folder', folderId: folder.parent_id } satisfies WorkspaceMoveItem;
  const foldersById = dialog === 'move' ? new Map(folders.map((candidate) => [candidate.id, candidate])) : new Map<string, Folder>();
  const copyLink = () => void copyWorkspaceLink(workspaceFolderHref(folder.id)).then(
    () => toast({ title: 'Link copied' }),
    () => toast({ title: 'Could not copy the link', variant: 'destructive' }),
  );

  return (
    <>
      <WorkspaceRowMenu name={folder.name} grid={grid} {...rowMenu} onCopy={copyLink}>
        <DropdownMenuItem onSelect={copyLink}><Copy />Copy link</DropdownMenuItem>
        {!folder.deleted_at && <>
          <DropdownMenuItem onSelect={() => setDialog('rename')}><Pencil />Rename folder</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog('move')}><FolderInput />Move folder</DropdownMenuItem>
        </>}
        <DropdownMenuSeparator />
        {folder.deleted_at ? <DropdownMenuItem disabled={change.isPending} onSelect={() => change.mutate('restore')}><RotateCcw />Restore folder</DropdownMenuItem>
          : <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDialog('trash')}><Trash2 />Delete folder</DropdownMenuItem>}
      </WorkspaceRowMenu>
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
      {dialog === 'trash' && <Dialog open onOpenChange={(open) => { if (!open && !change.isPending) setDialog(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete folder</DialogTitle>
            <DialogDescription>Only empty folders can be deleted. You can restore this folder from Files.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)} disabled={change.isPending}>Cancel</Button>
            <Button variant="destructive" onClick={() => change.mutate('trash')} disabled={change.isPending}>Delete folder</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    </>
  );
}
