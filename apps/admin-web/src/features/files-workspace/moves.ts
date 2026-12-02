import type { Folder } from '@/features/notes/types';
import { isMovableWorkspaceItemKind, type MovableWorkspaceItemKind } from './constants';

export const workspaceDragType = 'application/x-altitutor-workspace-item';

export type WorkspaceMoveItem = {
  id: string;
  kind: MovableWorkspaceItemKind | 'folder';
  folderId: string | null;
};

export function readWorkspaceDrag(payload: string): WorkspaceMoveItem | null {
  try {
    const item: unknown = JSON.parse(payload);
    if (item && typeof item === 'object' && 'id' in item && typeof item.id === 'string' &&
      'kind' in item && (item.kind === 'folder' || isMovableWorkspaceItemKind(item.kind)) &&
      'folderId' in item && (item.folderId === null || typeof item.folderId === 'string')) {
      return { id: item.id, kind: item.kind, folderId: item.folderId };
    }
  } catch {
    return null;
  }
  return null;
}

export function canMoveToFolder(item: WorkspaceMoveItem, destination: string | null, folders: ReadonlyMap<string, Folder>) {
  if (item.folderId === destination) return false;
  const visited = new Set<string>();
  for (let id = destination; id; ) {
    if (visited.has(id) || (item.kind === 'folder' && id === item.id)) return false;
    visited.add(id);
    const folder = folders.get(id);
    if (!folder || folder.deleted_at) return false;
    id = folder.parent_id;
  }
  return true;
}
