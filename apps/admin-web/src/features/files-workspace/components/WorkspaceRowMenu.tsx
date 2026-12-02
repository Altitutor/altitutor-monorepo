'use client';

import { useRef, type ReactNode } from 'react';
import { MoreVertical } from 'lucide-react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@altitutor/ui';
import { cn } from '@/shared/utils';

export function WorkspaceRowMenu({ name, grid, open, onOpenChange, children }: {
  name: string;
  grid: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} type="button" variant="ghost" size="icon" draggable={false} aria-label={`Actions for ${name}`}
          className={cn('absolute right-2 size-7 rounded-full', grid ? 'bottom-3' : 'top-1/2 -translate-y-1/2')}
          onPointerDown={(event) => event.preventDefault()}
          onClick={(event) => { if (!event.ctrlKey) onOpenChange(!open); }}>
          <MoreVertical className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="[&_[role=menuitem]]:gap-2 [&_svg]:size-4 [&_svg]:shrink-0"
        onFocusOutside={(event) => {
          const target = event.detail.originalEvent.target;
          if (target instanceof Node && trigger.current?.parentElement?.contains(target)) event.preventDefault();
        }}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
