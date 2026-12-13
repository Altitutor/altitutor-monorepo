"use client";

import type { ReactNode } from "react";
import { MoreVertical } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@altitutor/ui";
import { AdminActionTooltip } from "./AdminActionTooltip";

export function PageActionsMenu({
  label = "Page actions",
  disabled = false,
  showTooltip = false,
  children,
}: {
  label?: string;
  disabled?: boolean;
  showTooltip?: boolean;
  children: ReactNode;
}) {
  const trigger = (
    <DropdownMenuTrigger asChild>
      <Button type="button" variant="outline" size="icon" className="size-8 rounded-full"
        data-shortcut-menu aria-keyshortcuts="M" aria-label={label} disabled={disabled}>
        <MoreVertical className="size-4" aria-hidden />
      </Button>
    </DropdownMenuTrigger>
  );
  return (
    <DropdownMenu modal={false}>
      {showTooltip ? <AdminActionTooltip label={label} shortcut="M">{trigger}</AdminActionTooltip> : trigger}
      <DropdownMenuContent align="end" className="[&_[role=menuitem]]:gap-2 [&_[role=menuitem]>svg]:shrink-0">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
