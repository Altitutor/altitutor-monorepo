'use client';

import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { Folder } from '@/features/notes/types';
import { canMoveToFolder, readWorkspaceDrag, workspaceDragType, type WorkspaceMoveItem } from '../moves';

export function useWorkspaceDrag(
  folders: Folder[],
  onMove: (item: WorkspaceMoveItem, destination: string | null) => Promise<boolean>,
) {
  const current = useRef<WorkspaceMoveItem | null>(null);
  const [dragging, setDragging] = useState(false);
  const [target, setTarget] = useState<string | null>();
  const foldersById = useMemo(() => new Map(folders.map((folder) => [folder.id, folder])), [folders]);

  function endDrag() {
    current.current = null;
    setDragging(false);
    setTarget(undefined);
  }

  useEffect(() => {
    window.addEventListener('dragend', endDrag);
    return () => window.removeEventListener('dragend', endDrag);
  }, []);

  function startDrag(event: DragEvent<HTMLElement>, item: WorkspaceMoveItem) {
    current.current = item;
    event.dataTransfer.effectAllowed = item.kind === 'file' || item.kind === 'document' ? 'copyMove' : 'move';
    event.dataTransfer.setData(workspaceDragType, JSON.stringify(item));
    setDragging(true);
  }

  function dropProps(destination: string | null) {
    return {
      'data-drop-active': target === destination ? 'true' : undefined,
      onDragOver(event: DragEvent<HTMLElement>) {
        if (!event.dataTransfer.types.includes(workspaceDragType)) return;
        event.preventDefault();
        event.stopPropagation();
        const allowed = current.current
          ? canMoveToFolder(current.current, destination, foldersById)
          : destination === null || foldersById.has(destination);
        event.dataTransfer.dropEffect = allowed ? 'move' : 'none';
        setTarget(allowed ? destination : undefined);
      },
      onDragLeave(event: DragEvent<HTMLElement>) {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setTarget((active) => active === destination ? undefined : active);
      },
      onDrop(event: DragEvent<HTMLElement>) {
        if (!event.dataTransfer.types.includes(workspaceDragType)) return;
        event.preventDefault();
        event.stopPropagation();
        const item = readWorkspaceDrag(event.dataTransfer.getData(workspaceDragType));
        endDrag();
        if (item && canMoveToFolder(item, destination, foldersById)) void onMove(item, destination);
      },
    };
  }

  return { dragging, target, startDrag, dropProps };
}

export type WorkspaceDrag = ReturnType<typeof useWorkspaceDrag>;
