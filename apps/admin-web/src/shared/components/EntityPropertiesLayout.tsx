"use client";

import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  Button,
  ResponsiveResizablePanels,
} from "@altitutor/ui";
import { PanelRight, X } from "lucide-react";
import { cn } from "@/shared/utils";
import { AdminActionTooltip } from "./AdminActionTooltip";
import styles from "./entity-properties-layout.module.css";

type PropertiesState = {
  narrow: boolean;
  collapsible: boolean;
  open: boolean;
  id: string;
  setOpen: (open: boolean) => void;
  setAnimate: (animate: boolean) => void;
};
const PropertiesContext = createContext<PropertiesState | null>(null);

/** The same control is placed in each record's own header, including accessory records. */
export function InlineEntityProperties({ children }: { children: ReactNode }) {
  const state = useContext(PropertiesContext);
  return state?.narrow === false ? null : children;
}

export function EntityPropertiesToggle({ className, showTooltip = false }: {
  className?: string;
  showTooltip?: boolean;
} = {}) {
  const state = useContext(PropertiesContext);
  if (!state || (!state.narrow && !state.collapsible)) return null;
  const button = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn("h-9 w-9 shrink-0 text-muted-foreground aria-expanded:bg-muted", className)}
      aria-label="Right sidebar"
      aria-controls={state.id}
      aria-expanded={state.open}
      data-entity-properties-toggle
      onClick={(event) => {
        state.setAnimate(event.detail > 0);
        if (!state.narrow) state.setOpen(!state.open);
      }}
    >
      <PanelRight className="h-4 w-4" />
    </Button>
  );
  const trigger = state.narrow ? <DialogPrimitive.Trigger asChild>{button}</DialogPrimitive.Trigger> : button;
  return showTooltip ? <AdminActionTooltip label="Right sidebar">{trigger}</AdminActionTooltip> : trigger;
}

/** Properties follow the record's available width, rather than the browser width. */
export function EntityPropertiesLayout({
  id,
  sidebar,
  children,
  resizable = false,
  narrowAt = 1000,
  primaryMinSize = 480,
  secondaryMinSize = 280,
  editing = false,
  collapsedByDefault = false,
  header,
}: {
  id: string;
  sidebar: ReactNode;
  children: ReactNode;
  resizable?: boolean;
  narrowAt?: number;
  primaryMinSize?: number;
  secondaryMinSize?: number;
  editing?: boolean;
  collapsedByDefault?: boolean;
  header?: ReactNode;
}) {
  const [sidebarHost, setSidebarHost] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const host = document.createElement("div");
    host.className = "h-full min-h-0";
    setSidebarHost(host);
  }, []);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [narrow, setNarrow] = useState(true);
  const [open, setOpen] = useState(false);
  const [animate, setAnimate] = useState(false);
  useLayoutEffect(() => {
    if (!root) return;
    let previous: boolean | undefined;
    const update = (width: number) => {
      const next = width < narrowAt;
      setNarrow(next);
      if (next !== previous && !collapsedByDefault) setOpen(false);
      previous = next;
    };
    update(root.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) =>
      update(entry.contentRect.width),
    );
    observer.observe(root);
    return () => observer.disconnect();
  }, [root, narrowAt, collapsedByDefault]);
  const sidebarRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!editing) return;
    if (narrow || collapsedByDefault) setOpen(true);
    else sidebarRef.current?.focus();
  }, [editing, narrow, collapsedByDefault]);
  const showWideSidebar = !narrow && (!collapsedByDefault || open);
  const properties = (
    <aside
      id={id}
      aria-label="Properties"
      tabIndex={-1}
      className="h-full min-h-0 overflow-y-auto"
      ref={(node) => {
        sidebarRef.current = node;
        if (node && sidebarHost && sidebarHost.parentNode !== node)
          node.appendChild(sidebarHost);
      }}
    />
  );
  return (
    <PropertiesContext.Provider value={{ narrow, collapsible: collapsedByDefault, open, id, setOpen, setAnimate }}>
      <DialogPrimitive.Root
        open={narrow && open}
        onOpenChange={setOpen}
        modal={false}
      >
        {header}
        <div
          ref={setRoot}
          className="relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden"
          data-entity-properties-layout
        >
          {showWideSidebar && resizable ? (
            <ResponsiveResizablePanels
              id={id}
              primary={children}
              secondary={properties}
              primaryMinSize={primaryMinSize}
              secondaryMinSize={secondaryMinSize}
              secondaryMaxSize={520}
              handleLabel="Resize details sidebar"
            />
          ) : (
            <>
              <div
                className="flex min-h-0 min-w-0 flex-1 flex-col"
              >
                {children}
              </div>
              {!narrow && collapsedByDefault && (
                <div className={styles.wideSidebar} data-open={open} data-motion={animate} aria-hidden={!open} inert={!open}>
                  <div className="h-full w-96 border-l bg-background">{properties}</div>
                </div>
              )}
              {showWideSidebar && !collapsedByDefault && (
                <div className="h-full w-96 shrink-0 border-l bg-background">
                  {properties}
                </div>
              )}
            </>
          )}
          {narrow && root && (
            <DialogPrimitive.Portal container={root}>
              <DialogPrimitive.Content
                aria-describedby={undefined}
                className={`absolute inset-y-0 right-0 z-40 flex w-[min(100%,24rem)] min-w-0 flex-col border-l bg-background pt-10 shadow-xl outline-none ${styles.drawer}`}
                data-motion={animate}
                onEscapeKeyDown={() => setAnimate(false)}
                onInteractOutside={(event) => event.preventDefault()}
              >
                <DialogPrimitive.Title className="sr-only">Right sidebar</DialogPrimitive.Title>
                <DialogPrimitive.Close asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute right-2 top-2 h-8 w-8"
                    aria-label="Close sidebar"
                    onClick={(event) => setAnimate(event.detail > 0)}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </DialogPrimitive.Close>
                <div className="min-h-0 flex-1">{properties}</div>
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          )}
          {sidebarHost && createPortal(sidebar, sidebarHost)}
        </div>
      </DialogPrimitive.Root>
    </PropertiesContext.Provider>
  );
}
