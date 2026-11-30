"use client";
import { useMemo, useRef, useState } from "react";
import { Calendar, ChevronRight } from "lucide-react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, useSearchableAction } from "@altitutor/ui";
import { ActionEntityChip } from "./ActionEntityChip";
import type { RecordMenuAction } from "@/shared/components/recordMenuActions";

function ReferenceActionButton({
  action,
  onActivate,
}: {
  action: RecordMenuAction;
  onActivate?: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const content = useMemo(() => <>
    <action.icon className="mr-2 size-4 shrink-0" />
    <span>{action.renderTitle ?? action.title}</span>
    {action.context && <ActionEntityChip {...action.context} />}
  </>, [action]);
  useSearchableAction(ref, Boolean(action.disabled), false, {content, destructive:action.destructive});
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="sm"
      disabled={action.disabled}
      aria-label={action.context ? `${action.title} (${action.context.label})` : action.title}
      className={`h-auto w-full justify-start whitespace-normal py-1.5 text-left hover:bg-muted dark:hover:bg-muted focus-visible:bg-muted ${action.destructive ? "text-destructive dark:text-destructive hover:text-destructive dark:hover:text-destructive" : ""}`}
      onClick={(event) => {
        onActivate?.();
        (event.shiftKey ? action.openInNewPane ?? action.action : action.action)();
      }}
    >
      {content}
    </Button>
  );
}

function ReferenceActionGroup({
  group,
  actions,
  onActivate,
}: {
  group: string;
  actions: RecordMenuAction[];
  onActivate?: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useSearchableAction(ref, false, false);
  const portal = ref.current?.closest("[data-entity-reference-preview]")?.parentElement;
  return (
    <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          ref={ref}
          variant="ghost"
          size="sm"
          className="h-auto w-full justify-start py-1.5"
          onClick={(event) => { if (event.detail === 0) setOpen(true); }}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") {
              event.preventDefault();
              setOpen(true);
            }
          }}
        >
          <Calendar className="mr-2 size-4 shrink-0" />
          {group}
          <ChevronRight className="ml-auto size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" portalContainer={portal}>
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.id}
            disabled={action.disabled}
            onClick={(event) => {
              onActivate?.();
              (event.shiftKey ? action.openInNewPane ?? action.action : action.action)();
            }}
          >
            <action.icon className="mr-2 size-4 shrink-0" />
            {action.renderTitle ?? action.title}
            {action.context && <ActionEntityChip {...action.context} />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ReferenceActionList({
  actions,
  onActivate,
}: {
  actions: RecordMenuAction[];
  onActivate?: () => void;
}) {
  const groups = new Map<string, RecordMenuAction[]>();
  for (const action of actions) {
    if (!action.group) continue;
    const members = groups.get(action.group) ?? [];
    members.push(action);
    groups.set(action.group, members);
  }
  return (
    <div className="space-y-0.5">
      {actions.filter((action) => !action.group && !action.destructive).map((action) => (
        <ReferenceActionButton key={action.id} action={action} onActivate={onActivate} />
      ))}
      {[...groups].map(([group, members]) => (
        <ReferenceActionGroup key={group} group={group} actions={members} onActivate={onActivate} />
      ))}
      {actions.filter((action) => !action.group && action.destructive).map((action) => (
        <ReferenceActionButton key={action.id} action={action} onActivate={onActivate} />
      ))}
    </div>
  );
}
