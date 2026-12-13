"use client";

import type { ReactNode } from "react";
import { MoreVertical } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@altitutor/ui";

export function PageActionsMenu({
  label = "Page actions",
  disabled = false,
  children,
}: {
  label?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="icon" className="size-8 rounded-full"
          data-shortcut-menu aria-keyshortcuts="M" aria-label={label} disabled={disabled}>
          <MoreVertical className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="[&_[role=menuitem]]:gap-2 [&_[role=menuitem]>svg]:shrink-0">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
