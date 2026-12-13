"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { Button, InlineActionPanel, useSearchableAction } from "@altitutor/ui";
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useSearchableAction(triggerRef, false, false);
  useEffect(() => {
    if (open) backRef.current?.focus();
  }, [open]);

  function close() {
    setOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  return (
    <div onKeyDown={(event) => {
      if (open && (event.key === "Escape" || event.key === "ArrowLeft")) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}>
      <Button
        ref={triggerRef}
        variant="ghost"
        size="sm"
        aria-expanded={open}
        className={open ? "sr-only" : "h-auto w-full justify-start py-1.5"}
        tabIndex={open ? -1 : undefined}
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <Calendar aria-hidden className="mr-2 size-4 shrink-0" />
        {group}
        <ChevronRight aria-hidden className="ml-auto size-4" />
      </Button>
      {open && (
        <InlineActionPanel>
        <div role="group" aria-label={group} onKeyDown={(event) => {
          if (event.key === "Escape" || event.key === "ArrowLeft") {
            event.preventDefault(); event.stopPropagation(); close();
          }
        }} className="ml-2 space-y-0.5 border-l pl-2">
          <Button ref={backRef} type="button" variant="ghost" size="sm" className="h-auto w-full justify-start py-1.5" onClick={close}>
            <ChevronLeft aria-hidden className="mr-2 size-4" /> Back to actions
          </Button>
          {actions.map((action) => <ReferenceActionButton key={action.id} action={action} onActivate={onActivate} />)}
        </div>
        </InlineActionPanel>
      )}
    </div>
  );
}

export function ReferenceActionList({
  actions,
  onActivate,
  beforeDestructive,
}: {
  actions: RecordMenuAction[];
  onActivate?: () => void;
  beforeDestructive?: ReactNode;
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
      {beforeDestructive}
      {actions.filter((action) => !action.group && action.destructive).map((action) => (
        <ReferenceActionButton key={action.id} action={action} onActivate={onActivate} />
      ))}
    </div>
  );
}
