'use client';

import { useState, type Dispatch, type KeyboardEvent, type MouseEvent, type ReactNode, type SetStateAction } from 'react';
import { Copy, Download, MoreHorizontal } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@altitutor/ui';
import { EmailActionGroup } from '@/features/email/components/EmailActions';
import { EmailIconButton } from '@/features/email/components/EmailIconButton';
import { cn } from '@/shared/utils';

type MenuSelection =
  | { kind: 'ellipsis' }
  | { kind: 'context'; x: number; y: number; keyboardOrigin?: HTMLElement }
  | null;

export function useWorkspaceRowMenu() {
  const [menu, setMenu] = useState<MenuSelection>(null);
  function openFromRow(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>, point?: { x: number; y: number }) {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    const origin = event.target instanceof HTMLElement ? event.target : event.currentTarget;
    event.preventDefault();
    event.stopPropagation();
    const bounds = origin.getBoundingClientRect();
    setMenu({
      kind: 'context',
      x: point?.x ?? bounds.left,
      y: point?.y ?? bounds.bottom,
      keyboardOrigin: point ? undefined : origin,
    });
  }

  return {
    menu, setMenu,
    contextProps: {
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        openFromRow(event, event.button === 2 || event.clientX || event.clientY
          ? { x: event.clientX, y: event.clientY } : undefined);
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) openFromRow(event);
      },
    },
  };
}

export function WorkspaceRowMenu({ name, grid, menu, setMenu, onCopy, onDownload, downloading, children }: {
  name: string;
  grid: boolean;
  menu: MenuSelection;
  setMenu: Dispatch<SetStateAction<MenuSelection>>;
  onCopy: () => void;
  onDownload?: () => void;
  downloading?: boolean;
  children: ReactNode;
}) {
  const context = menu?.kind === 'context' ? menu : null;
  const contentStyles = '[&_[role=menuitem]]:gap-2 [&_svg]:size-4 [&_svg]:shrink-0';
  return (
    <>
      <DropdownMenu modal={false} open={menu?.kind === 'ellipsis'} onOpenChange={(open) => {
        setMenu((current) => open ? { kind: 'ellipsis' } : current?.kind === 'ellipsis' ? null : current);
      }}>
        <div className={cn(
          'pointer-events-none absolute right-2 z-10 opacity-0 transition-opacity group-hover/file-row:pointer-events-auto group-hover/file-row:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 group-has-[:focus-visible]/file-row:opacity-100 motion-reduce:transition-none [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100',
          grid ? 'top-2' : 'top-1/2 -translate-y-1/2',
          menu?.kind === 'ellipsis' && 'pointer-events-auto opacity-100',
        )}>
          <EmailActionGroup label={`Quick actions for ${name}`}>
            <EmailIconButton label={`Copy link to ${name}`} className="size-7" onClick={onCopy}><Copy className="size-3.5" /></EmailIconButton>
            {onDownload && <EmailIconButton label={`Download ${name}`} className="size-7" disabled={downloading}
              onClick={onDownload}><Download className="size-3.5" /></EmailIconButton>}
            <DropdownMenuTrigger asChild>
              <EmailIconButton draggable={false} label={`Actions for ${name}`} className="size-7">
                <MoreHorizontal className="size-4" />
              </EmailIconButton>
            </DropdownMenuTrigger>
          </EmailActionGroup>
        </div>
        {!context && <DropdownMenuContent align="end" className={contentStyles}>{children}</DropdownMenuContent>}
      </DropdownMenu>
      <DropdownMenu modal={false} open={!!context} onOpenChange={(open) => {
        if (!open) setMenu((current) => current?.kind === 'context' ? null : current);
      }}>
        <DropdownMenuTrigger asChild>
          <span tabIndex={-1} aria-hidden className="pointer-events-none fixed size-px"
            style={context ? { left: context.x, top: context.y } : undefined} />
        </DropdownMenuTrigger>
        {context && <DropdownMenuContent align="start" className={contentStyles} aria-labelledby={undefined}
          aria-label={`Actions for ${name}`} data-files-row-context-menu onCloseAutoFocus={(event) => {
            event.preventDefault();
            const origin = context.keyboardOrigin;
            if (origin?.isConnected && origin.ownerDocument.activeElement === origin.ownerDocument.body) {
              origin.focus({ preventScroll: true });
            }
          }}>
          {children}
        </DropdownMenuContent>}
      </DropdownMenu>
    </>
  );
}

export async function copyWorkspaceLink(href: string) {
  await navigator.clipboard.writeText(new URL(href, window.location.origin).href);
}
