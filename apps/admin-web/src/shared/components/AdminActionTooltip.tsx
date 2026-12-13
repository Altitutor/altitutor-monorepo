import type { ReactElement } from "react";
import { KeyboardShortcut, Tooltip, TooltipContent, TooltipTrigger } from "@altitutor/ui";

export function AdminActionTooltip({ children, label, shortcut }: {
  children: ReactElement;
  label: string;
  shortcut?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent className="flex items-center gap-2">
        {label}
        {shortcut && <KeyboardShortcut keys={[shortcut]} />}
      </TooltipContent>
    </Tooltip>
  );
}
