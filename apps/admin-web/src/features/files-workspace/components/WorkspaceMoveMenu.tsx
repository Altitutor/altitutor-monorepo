'use client';

import { useState } from 'react';
import { FolderInput } from 'lucide-react';
import { DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, SearchableSelectInline } from '@altitutor/ui';
import type { Folder } from '@/features/notes/types';
import { canMoveToFolder, type WorkspaceMoveItem } from '../moves';

export function WorkspaceMoveMenu({ item, folders, onMove, onClose }: {
  item: WorkspaceMoveItem;
  folders: Folder[];
  onMove: (item: WorkspaceMoveItem, destination: string | null) => Promise<boolean>;
  onClose: () => void;
}) {
  const [moving, setMoving] = useState(false);
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const current = item.folderId ? byId.get(item.folderId) ?? null : null;
  const destinations = folders.filter((folder) => folder.id === item.folderId || canMoveToFolder(item, folder.id, byId));
  function folderLabel(folder: Folder) {
    const parts = [folder.name];
    const visited = new Set([folder.id]);
    let parent = folder.parent_id ? byId.get(folder.parent_id) : undefined;
    while (parent && !visited.has(parent.id)) {
      parts.unshift(parent.name);
      visited.add(parent.id);
      parent = parent.parent_id ? byId.get(parent.parent_id) : undefined;
    }
    return parts.join(' / ');
  }

  return <DropdownMenuSub>
    <DropdownMenuSubTrigger className="gap-2" disabled={moving}><FolderInput />Move to folder</DropdownMenuSubTrigger>
    <DropdownMenuSubContent className="w-[min(320px,90vw)] p-0" onFocusOutside={(event) => event.preventDefault()}>
      <SearchableSelectInline items={destinations} value={current} getItemId={(folder) => folder.id}
        getItemLabel={folderLabel} allowClear clearLabel="Files root" searchPlaceholder="Search destination folders…"
        onValueChange={(next) => {
          const nextId = next?.id ?? null;
          if (moving || nextId === item.folderId) return;
          setMoving(true);
          void onMove(item, nextId).then((saved) => { if (saved) onClose(); })
            .finally(() => setMoving(false));
        }} />
    </DropdownMenuSubContent>
  </DropdownMenuSub>;
}
