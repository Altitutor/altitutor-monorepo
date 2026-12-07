'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DropdownMenuItem, DropdownMenuSeparator, useToast } from '@altitutor/ui';
import { restoreBusinessRecord } from '@/features/deleted-records/api';
import { foldersKeys } from '@/features/notes/api/queryKeys';
import type { Folder } from '@/features/notes/types';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { filesWorkspaceKey, workspaceFolderHref } from '../constants';
import { type WorkspaceMoveItem } from '../moves';
import { copyWorkspaceLink, useWorkspaceRowMenu, WorkspaceRowMenu } from './WorkspaceRowMenu';
import { WorkspaceMoveMenu } from './WorkspaceMoveMenu';

export function FolderActions({ folder, folders, grid, rowMenu, onMove, onRename }: {
  folder: Folder;
  folders: Folder[];
  grid: boolean;
  rowMenu: Pick<ReturnType<typeof useWorkspaceRowMenu>, 'menu' | 'setMenu'>;
  onMove: (item: WorkspaceMoveItem, destination: string | null) => Promise<boolean>;
  onRename: () => void;
}) {
  const [confirmTrash, setConfirmTrash] = useState(false);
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
      setConfirmTrash(false);
    },
    onError: (error) => toast({ title: 'Could not update the folder', description: error.message, variant: 'destructive' }),
  });
  const item = { id: folder.id, kind: 'folder', folderId: folder.parent_id } satisfies WorkspaceMoveItem;
  const copyLink = () => void copyWorkspaceLink(workspaceFolderHref(folder.id)).then(
    () => toast({ title: 'Link copied' }),
    () => toast({ title: 'Could not copy the link', variant: 'destructive' }),
  );

  return (
    <>
      <WorkspaceRowMenu name={folder.name} grid={grid} {...rowMenu} onCopy={copyLink}>
        <DropdownMenuItem onSelect={copyLink}><Copy />Copy link</DropdownMenuItem>
        {!folder.deleted_at && <>
          <DropdownMenuItem onSelect={() => { rowMenu.setMenu(null); onRename(); }}><Pencil />Rename folder</DropdownMenuItem>
          <WorkspaceMoveMenu item={item} folders={folders} onMove={onMove} onClose={() => rowMenu.setMenu(null)} />
        </>}
        <DropdownMenuSeparator />
        {folder.deleted_at ? <DropdownMenuItem disabled={change.isPending} onSelect={() => change.mutate('restore')}><RotateCcw />Restore folder</DropdownMenuItem>
          : <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setConfirmTrash(true)}><Trash2 />Delete folder</DropdownMenuItem>}
      </WorkspaceRowMenu>
      {confirmTrash && <Dialog open onOpenChange={(open) => { if (!open && !change.isPending) setConfirmTrash(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete folder</DialogTitle>
            <DialogDescription>Only empty folders can be deleted. You can restore this folder from Files.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmTrash(false)} disabled={change.isPending}>Cancel</Button>
            <Button variant="destructive" onClick={() => change.mutate('trash')} disabled={change.isPending}>Delete folder</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
    </>
  );
}
