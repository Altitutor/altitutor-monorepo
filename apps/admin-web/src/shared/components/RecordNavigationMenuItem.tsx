"use client";

import type { ReactNode } from "react";
import { DropdownMenuItem } from "@altitutor/ui";
import { openReferenceInPane, requestPane } from "./pane-workspace/pane-routing";

export function RecordNavigationMenuItem({
  type,
  id,
  href,
  className,
  onOpen,
  children,
}: {
  className?: string;
  onOpen: () => void;
  children: ReactNode;
} & ({ href: string; type?: never; id?: never } | { type: string; id: string; href?: never })) {
  return (
    <DropdownMenuItem
      className={className}
      onClick={(event) => {
        if (!event.shiftKey || !(href !== undefined ? requestPane("open", href) : openReferenceInPane(type, id))) onOpen();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !event.shiftKey) return;
        event.preventDefault();
        event.currentTarget.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }));
      }}
    >
      {children}
    </DropdownMenuItem>
  );
}
