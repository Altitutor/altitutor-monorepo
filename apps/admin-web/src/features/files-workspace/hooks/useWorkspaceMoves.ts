'use client';

import { useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@altitutor/ui';
import { foldersApi } from '@/features/notes/api/folders';
import { notesApi } from '@/features/notes/api/notes';
import { foldersKeys, notesKeys } from '@/features/notes/api/queryKeys';
import { changeDatabase, getDatabase } from '@/features/workspace-databases/api';
import { workspaceDatabaseKey } from '@/features/workspace-databases/contract';
import { changeWorkbook, getWorkbook } from '@/features/spreadsheets/api';
import { changeWorkspaceFile, workspaceRequest } from '../api/files';
import { filesWorkspaceKey } from '../constants';
import type { WorkspaceMoveItem } from '../moves';

const activeUndoToasts = new Map<string, string>();

function requireCurrentPlacement(
  currentFolder: string | null, expectedFolder: string | null, currentRevision: number, expectedRevision?: number,
) {
  if (currentFolder !== expectedFolder || (expectedRevision !== undefined && currentRevision !== expectedRevision)) {
    throw new Error('This item changed after the move.');
  }
}

async function moveItem({ id, kind, folderId }: WorkspaceMoveItem, destination: string | null, expectedRevision?: number): Promise<number> {
  switch (kind) {
    case 'file': {
      const result = await changeWorkspaceFile(id, {
        type: 'move', folderId: destination, expectedFolderId: folderId, expectedMoveRevision: expectedRevision,
      });
      if (typeof result.moveRevision !== 'number') throw new Error('The server could not verify this move.');
      return result.moveRevision;
    }
    case 'form': {
      const result = await workspaceRequest<{ moveRevision: number }>(`/forms/${encodeURIComponent(id)}`, 'PATCH', {
        type: 'move', folderId: destination, expectedFolderId: folderId, expectedMoveRevision: expectedRevision,
      });
      return result.moveRevision;
    }
    case 'folder': {
      const folder = await foldersApi.get(id);
      if (!folder || folder.deleted_at) throw new Error('This folder is unavailable.');
      requireCurrentPlacement(folder.parent_id, folderId, folder.admin_revision, expectedRevision);
      const result = await foldersApi.update(id, { parent_id: destination }, folder.admin_revision);
      return result.admin_revision;
    }
    case 'document': {
      const note = await notesApi.get(id);
      if (!note || note.deleted_at) throw new Error('This document is unavailable.');
      requireCurrentPlacement(note.folder_id, folderId, note.admin_revision, expectedRevision);
      const result = await notesApi.update(id, { folder_id: destination }, note.admin_revision);
      return result.admin_revision;
    }
    case 'database': {
      const { database } = await getDatabase(id);
      requireCurrentPlacement(database.folderId, folderId, database.schemaRevision, expectedRevision);
      const result = await changeDatabase(id, {
        type: 'move-database', folderId: destination, expectedSchemaRevision: database.schemaRevision,
      }, crypto.randomUUID());
      if (result.status === 'conflict') throw new Error('This database changed. Try again.');
      return result.schemaRevision;
    }
    case 'workbook': {
      const workbook = await getWorkbook(id);
      requireCurrentPlacement(workbook.folderId, folderId, workbook.structureRevision, expectedRevision);
      const result = await changeWorkbook(id, {
        type: 'move', folderId: destination, expectedStructureRevision: workbook.structureRevision, requestId: crypto.randomUUID(),
      });
      if (result.status === 'conflict') throw new Error('This spreadsheet changed. Try again.');
      return result.structureRevision;
    }
  }
}

export function useWorkspaceMoves() {
  const cache = useQueryClient();
  const { toast, dismiss } = useToast();
  const pending = useRef(new Set<string>());

  async function move(item: WorkspaceMoveItem, destination: string | null, expectedRevision?: number) {
    const itemKey = `workspace-move:${item.kind}:${item.id}`;
    if (item.folderId === destination || pending.current.has(itemKey)) return false;
    pending.current.add(itemKey);
    const undo = expectedRevision !== undefined;
    try {
      const moveRevision = await moveItem(item, destination, expectedRevision);
      await Promise.all([
        cache.invalidateQueries({ queryKey: filesWorkspaceKey }),
        ...(item.kind === 'folder' || item.kind === 'document' ? [
          cache.invalidateQueries({ queryKey: foldersKeys.all }),
          cache.invalidateQueries({ queryKey: notesKeys.all }),
        ] : []),
        ...(item.kind === 'database' ? [cache.invalidateQueries({ queryKey: workspaceDatabaseKey(item.id) })] : []),
        ...(item.kind === 'workbook' ? [cache.invalidateQueries({ queryKey: ['workspace-workbook'] })] : []),
      ]);
      const previousToast = activeUndoToasts.get(itemKey);
      if (previousToast) {
        activeUndoToasts.delete(itemKey);
        dismiss(previousToast);
      }
      if (undo) toast({ title: 'Move undone' });
      else {
        const toastId = `${itemKey}:${moveRevision}`;
        activeUndoToasts.set(itemKey, toastId);
        toast({
          id: toastId,
          title: destination ? 'Moved to folder' : 'Moved to Files root',
          action: {
            label: 'Undo',
            onClick: () => { void move({ ...item, folderId: destination }, item.folderId, moveRevision); },
          },
          onDismiss: () => {
            if (activeUndoToasts.get(itemKey) === toastId) activeUndoToasts.delete(itemKey);
          },
        });
      }
      return true;
    } catch (error) {
      toast({ title: undo ? 'Could not undo move' : 'Could not move item',
        description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
      return false;
    } finally {
      pending.current.delete(itemKey);
    }
  }

  return move;
}
