'use client';

import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, Input,
  Tooltip, TooltipContent, TooltipTrigger } from '@altitutor/ui';
import { Pencil } from 'lucide-react';

export function WorkbookIconButton({ label, children, className, disabled, pressed, onClick }: {
  label: string; children: ReactNode; className?: string; disabled?: boolean; pressed?: boolean; onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={label} aria-pressed={pressed} className={className}
          disabled={disabled} onClick={onClick}>{children}</Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function WorkbookContextMenu({ point, side, label, children, close, restoreFocus }: {
  point: { x: number; y: number } | null;
  side: 'top' | 'bottom'; label: string; children: ReactNode;
  close: () => void; restoreFocus: () => void;
}) {
  return (
    <DropdownMenu modal={false} open={!!point} onOpenChange={(open) => { if (!open) close(); }}>
      {point && createPortal(
        <DropdownMenuTrigger asChild>
          <span tabIndex={-1} aria-hidden className="pointer-events-none fixed size-0"
            style={{ left: point.x, top: point.y }} />
        </DropdownMenuTrigger>, document.body,
      )}
      {point && (
        <DropdownMenuContent aria-labelledby={undefined} aria-label={label} align="start" side={side} sideOffset={0} collisionPadding={8}
          className="max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-44 overflow-y-auto data-[state=open]:animate-none data-[state=closed]:animate-none [&_svg]:size-4"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            restoreFocus();
          }}>
          {children}
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  );
}

export function WorkbookNameField({ name, revision, disabled, onSave }: {
  name: string; revision: number; disabled: boolean; onSave: (name: string, expectedRevision: number) => void;
}) {
  const [edit, setEdit] = useState<{ value: string; revision: number } | null>(null);
  if (!edit) {
    return (
      <button type="button" aria-label="Edit workbook name" disabled={disabled}
        className="group flex max-w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-muted disabled:opacity-70"
        onClick={() => setEdit({ value: name, revision })}>
        <span className="min-w-0 break-words">{name}</span>
        <Pencil aria-hidden className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
      </button>
    );
  }
  function save() {
    if (!edit) return;
    const text = edit.value.trim();
    if (!disabled && text && text !== name) onSave(text, edit.revision);
    setEdit(null);
  }
  return (
    <Input type="text" aria-label="Workbook name" value={edit.value} maxLength={255} disabled={disabled} autoFocus
      className="h-7 px-1 text-sm" onChange={(event) => setEdit({ ...edit, value: event.target.value })}
      onBlur={save} onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          save();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          setEdit(null);
        }
      }} />
  );
}
