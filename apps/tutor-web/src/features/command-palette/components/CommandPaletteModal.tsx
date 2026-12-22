'use client';

import { useEffect, useLayoutEffect, useRef, useState, type TouchEvent } from 'react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  lockOverlayPageScroll,
  overlayPinStyle,
  useMediaQuery,
  useVisualViewportRect,
} from '@altitutor/ui';
import { ViewClassModal } from '@/features/classes';
import { cn } from '@/shared/utils';
import { tutorDialogContentClass } from '@/shared/lib/tutor-visual';
import { CommandPalette } from './CommandPalette';

interface CommandPaletteModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function focusNavigatorSearch(content: HTMLElement) {
  content.querySelector<HTMLInputElement>('[role="combobox"]')?.focus({ preventScroll: true });
}

export function CommandPaletteModal({ isOpen, onClose }: CommandPaletteModalProps) {
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const dragStartYRef = useRef<number | null>(null);
  const dragOffsetRef = useRef(0);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [dragOffset, setDragOffset] = useState(0);
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [isClassModalOpen, setIsClassModalOpen] = useState(false);
  const viewportRect = useVisualViewportRect(isOpen && !isDesktop);

  useLayoutEffect(() => {
    if (isOpen && !returnFocusRef.current) {
      const focused = document.activeElement;
      returnFocusRef.current = focused instanceof HTMLElement && focused !== document.body
        ? focused
        : document.getElementById('tutor-quick-navigator-trigger');
    }
  }, [isOpen]);

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!isOpen || !content) return;
    const focused = document.activeElement;
    if (!content.contains(focused) || !focused?.getClientRects().length) {
      focusNavigatorSearch(content);
    }
  }, [isOpen, isDesktop]);

  useEffect(() => {
    if (!isOpen) {
      dragStartYRef.current = null;
      dragOffsetRef.current = 0;
      setDragOffset(0);
      return;
    }

    if (!isDesktop) return lockOverlayPageScroll();
  }, [isOpen, isDesktop]);

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    if (isDesktop) return;
    const touch = event.touches[0];
    if (!touch) return;

    const rect = event.currentTarget.getBoundingClientRect();
    if (touch.clientY > rect.top + 72) {
      dragStartYRef.current = null;
      return;
    }

    dragStartYRef.current = touch.clientY;
    dragOffsetRef.current = 0;
    setDragOffset(0);
  };

  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    if (dragStartYRef.current == null) return;

    const nextOffset = Math.max(0, (event.touches[0]?.clientY ?? dragStartYRef.current) - dragStartYRef.current);
    dragOffsetRef.current = nextOffset;
    setDragOffset(nextOffset);
    if (nextOffset > 0) event.preventDefault();
  };

  const handleTouchEnd = () => {
    if (dragOffsetRef.current > 96) {
      onClose();
    }
    dragStartYRef.current = null;
    dragOffsetRef.current = 0;
    setDragOffset(0);
  };

  const handleEntitySelected = (type: string, id: string) => {
    if (type === 'class') {
      setSelectedClassId(id);
      setIsClassModalOpen(true);
    }
  };

  return (
    <>
      <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
        <DialogContent
          ref={contentRef}
          mobilePresentation="bottom-sheet"
          hideCloseButton
          primaryShortcut={false}
          overlayClassName="z-[100]"
          className={cn(
            tutorDialogContentClass,
            'z-[101] gap-0 overflow-hidden p-0 max-md:inset-0 max-md:h-dvh max-md:max-h-none max-md:rounded-none max-md:pt-[env(safe-area-inset-top)]',
            'md:max-w-[min(56rem,calc(100vw-2rem))] md:h-[min(800px,calc(100dvh-2rem))] md:max-h-[min(800px,calc(100dvh-2rem))]',
          )}
          style={isDesktop ? undefined : overlayPinStyle({ viewport: viewportRect, dragOffset })}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (event.target instanceof HTMLElement) {
              focusNavigatorSearch(event.target);
            }
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (document.activeElement === document.body) {
              returnFocusRef.current?.focus({ preventScroll: true });
            }
            returnFocusRef.current = null;
          }}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
        >
          <DialogTitle className="sr-only">Quick Navigator</DialogTitle>
          <CommandPalette isOpen={isOpen} onClose={onClose} onEntitySelected={handleEntitySelected} />
        </DialogContent>
      </Dialog>

      {selectedClassId ? (
        <ViewClassModal
          isOpen={isClassModalOpen}
          onClose={() => {
            setIsClassModalOpen(false);
            setSelectedClassId(null);
          }}
          classId={selectedClassId}
        />
      ) : null}
    </>
  );
}
