"use client";

import * as React from "react";
import { useKeyboardHints, useKeyboardNavigation } from "./keyboard-navigation";
import { KeyboardShortcut } from "./keyboard-shortcut";
import { Plus } from "lucide-react";
import {
  displaySettingsMatch,
  getViewSettings,
  type QuickFilterConfig,
  encodeViewConfig,
  readViewSettings,
  type DisplaySettings,
  type SavedView,
} from "@altitutor/shared";
import { Button } from "./button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu";
import { Input } from "./input";
import { Checkbox } from "./checkbox";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./dialog";
import { cn } from "../lib/cn";
import {
  toolbarControlSelectedStyles,
  toolbarControlStyles,
  toolbarControlUnselectedStyles,
} from "../lib/toolbar-control-styles";

export interface ToolbarViewDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  busy: boolean;
  children: React.ReactNode;
  footer: React.ReactNode;
}

export interface ToolbarViewsService {
  Dialog?: React.ComponentType<ToolbarViewDialogProps>;
  ViewBadge?: React.ComponentType<{ view: SavedView; count?: number | null; layout?: string }>;
  protectFirstView?: boolean;
  seedViews?: (target: string, views: SavedView[]) => Promise<void>;
  persistedViews?: SavedView[];
  configureBadges?: boolean;
  /** Views provided by the screen are authoritative and shared with everyone who can access it. */
  sharedViewsOnly?: boolean;
  disabled?: boolean;
  revision?: number;
  openInNewPane?: (view: SavedView, settings: DisplaySettings, currentHref?: string) => void;
  userId: string | null;
  filterUserId?: string;
  shareLabel?: string;
  save: (
    view: Omit<SavedView, "id" | "created_at" | "updated_at"> & { id?: string },
    expectedRevision?: number,
  ) => Promise<SavedView>;
  remove?: (id: string, view: SavedView, expectedRevision?: number) => Promise<void>;
}
export function savedViewShowsBadge(config: QuickFilterConfig): boolean | undefined {
  const value = config.$show_badge?.[0];
  return typeof value === "boolean" ? value : undefined;
}

const ViewsContext = React.createContext<ToolbarViewsService | null>(null);
export const ToolbarViewsProvider = ViewsContext.Provider;

function initialViewRequest() {
  if (typeof window === "undefined") return undefined;
  const params = new URLSearchParams(window.location.search);
  const requested = params.get("viewPreset");
  if (requested) return requested;
  for (const key of params.keys()) {
    if (!["pane", "activePane", "hidePrimaryPane", "tab", "conversation", "folder"].includes(key)) return undefined;
  }
  return "default";
}

function starterViews(views: SavedView[], target: string, defaults: DisplaySettings, scope?: string) {
  const starters = views.filter((view) => view.id.startsWith("builtin:"));
  if (!starters.some((view) => /:(default|all|calendar|in_person|context-all|billing-adjustments|uninvoiced)$/.test(view.id))) {
    const entity = target.startsWith("form_report") || target === "form_responses" ? "responses" : target.replaceAll("-", " ");
    starters.unshift({
      id: `builtin:${target}:default`,
      name: `All ${entity}`,
      target_entity: target,
      user_id: null,
      created_at: "",
      updated_at: "",
      config: encodeViewConfig(defaults),
    });
  }
  return starters.map((view) => ({
    ...view,
    target_entity: target,
    ...(scope ? { id: `${view.id}:scope:${scope}`, config: { ...view.config, $seed_scope: [scope] } } : {}),
  }));
}

function DefaultToolbarViewDialog({
  open,
  onClose,
  title,
  description,
  busy,
  children,
  footer,
}: ToolbarViewDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent className="flex min-h-0 max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 sm:w-[36rem]">
        <DialogHeader className="shrink-0 px-6 pb-4 pt-6 pr-10">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter className="shrink-0 px-6 pb-6 pt-4">
          {footer}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function useMatchingView(
  views: SavedView[],
  current: DisplaySettings,
  defaults: DisplaySettings,
  timezone?: string,
  displayedLayout?: string,
  keepViewLayout = false,
) {
  const service = React.useContext(ViewsContext);
  const settings = views.map((view) => ({
    view,
    settings: readViewSettings(view.config, defaults, service?.filterUserId ?? service?.userId ?? undefined, timezone),
  }));
  const currentSettings = displayedLayout ? { ...current, layout: displayedLayout } : current;
  const exact = settings.find((entry) => displaySettingsMatch(currentSettings, entry.settings));
  if (exact || !displayedLayout) return exact?.view;
  return settings.find((entry) =>
    (keepViewLayout || !getViewSettings(entry.view.config)?.layout) &&
    displaySettingsMatch(currentSettings, { ...entry.settings, layout: displayedLayout }),
  )?.view;
}

export function ToolbarSavedViews({
  views,
  target,
  seedScope,
  includeSavedView,
  autoApplyDefaultView = true,
  current,
  defaults,
  onApply,
  countViewMatches,
  renderEditor,
  hideShortcutHints = false,
  committedViewHref,
  activeViewId,
  dateFilterTimezone,
  displayedViewLayout,
  keepViewLayout,
  reapplySelectedView = false,
}: {
  views: SavedView[];
  target?: string;
  seedScope?: string;
  includeSavedView?: (view: SavedView) => boolean;
  autoApplyDefaultView?: boolean;
  hideShortcutHints?: boolean;
  committedViewHref?: string;
  activeViewId?: string;
  dateFilterTimezone?: string;
  displayedViewLayout?: string;
  keepViewLayout?: boolean;
  reapplySelectedView?: boolean;
  current: DisplaySettings;
  defaults: DisplaySettings;
  onApply: (view: SavedView) => void;
  countViewMatches?: (settings: DisplaySettings) => number | null;
  renderEditor: (
    draft: DisplaySettings,
    onChange: (settings: DisplaySettings) => void,
  ) => React.ReactNode;
}) {
  const hintRoot = React.useRef<HTMLDivElement>(null);
  const hints = useKeyboardHints(hintRoot, "views");
  const keyboardEnabled = useKeyboardNavigation();
  const service = React.useContext(ViewsContext);
  const [overrides, setOverrides] = React.useState<Record<string, SavedView>>(
    {},
  );
  const [removedIds, setRemovedIds] = React.useState<Record<string, true>>(
    {},
  );
  const seedViews = service?.seedViews;
  const [initialView] = React.useState(() => {
    const requested = initialViewRequest();
    return !autoApplyDefaultView && requested === "default" ? undefined : requested;
  });
  const initialSettings = React.useRef(current);
  const handledInitialView = React.useRef<string | undefined>(undefined);
  const seedKey = target ? JSON.stringify([target, seedScope, views.filter((view) => view.id.startsWith("builtin:")).map((view) => view.id)]) : "";
  const seedDraft = React.useRef<SavedView[]>([]);
  if (target) {
    seedDraft.current = starterViews(views, target, defaults, seedScope);
  }
  React.useEffect(() => {
    if (!seedViews || !seedKey || !target) return;
    void seedViews(target, seedDraft.current).catch(() => {
      // The next mount can retry. Existing view definitions remain usable meanwhile.
    });
  }, [seedKey, seedViews, target]);
  const persisted = service?.persistedViews;
  const authoritative = Boolean(seedViews && persisted);
  const controlled = authoritative || service?.sharedViewsOnly === true;
  const storedViews = new Map(
    (authoritative ? persisted!.filter((view) => view.target_entity === target) : views)
      .filter((view) => !view.id.startsWith("builtin:"))
      .map((view) => [view.id, view]),
  );
  if (!controlled) {
    for (const view of Object.values(overrides)) storedViews.set(view.id, view);
  }
  const storedSeeds = new Map([...storedViews.values()].flatMap((view) => {
    const key = view.config.$seed_key?.[0];
    return typeof key === "string" ? [[key, view] as const] : [];
  }));
  const combined = [
    ...(seedViews ? seedDraft.current : views.filter((view) => view.id.startsWith("builtin:")))
      .map((view) => storedSeeds.get(view.id) ?? view),
    ...[...storedViews.values()].filter((view) => !view.config.$seed_key && (!includeSavedView || includeSavedView(view))),
  ].filter((view) => !removedIds[view.id] && !view.config.$seed_removed?.[0] &&
    (!seedViews || view.user_id === null || view.user_id === service.userId || view.user_id === service.filterUserId));

  const [selectedId, setSelectedId] = React.useState<string>();
  const match = useMatchingView(combined, current, defaults, dateFilterTimezone, displayedViewLayout, keepViewLayout);
  const selected = useMatchingView(combined.filter((view) => view.id === (activeViewId ?? selectedId)), current, defaults, dateFilterTimezone, displayedViewLayout, keepViewLayout);
  const active = selected ?? match;
  const applyView = (view: SavedView) => {
    if (seedKey) handledInitialView.current = seedKey;
    setSelectedId(view.id);
    onApply(view);
  };
  const firstView = combined[0];
  const requestedView = initialView === "default" ? firstView : combined.find((view) => view.id === initialView);
  React.useEffect(() => {
    if (!authoritative || handledInitialView.current === seedKey || !requestedView || requestedView.id.startsWith("builtin:")) return;
    if (initialView === "default" && !displaySettingsMatch(current, initialSettings.current)) {
      handledInitialView.current = seedKey;
      return;
    }
    if (initialView === "default" && (!requestedView.config.$seed_key || active?.id === requestedView.id)) {
      handledInitialView.current = seedKey;
      return;
    }
    applyView(requestedView);
  });
  const [editing, setEditing] = React.useState<SavedView | "new" | null>(null);
  const [draft, setDraft] = React.useState(current);
  const [name, setName] = React.useState("");
  const [shared, setShared] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [contextViewId, setContextViewId] = React.useState<string>();
  const [deleting, setDeleting] = React.useState<SavedView>();
  const [duplicate, setDuplicate] = React.useState(false);
  const [showBadge, setShowBadge] = React.useState(false);
  const expectedRevision = React.useRef<number | undefined>(undefined);
  const canEdit = (view: SavedView) => Boolean(service && !service.disabled && !view.id.startsWith("builtin:"));
  const canDelete = (view: SavedView) =>
    Boolean(service?.remove && canEdit(view) && (!service.protectFirstView || combined[0]?.id !== view.id));

  const edit = (view: SavedView | "new", asDuplicate = false) => {
    expectedRevision.current = service?.revision;
    setEditing(view);
    setDuplicate(asDuplicate);
    setName(view === "new" ? "" : asDuplicate ? `${view.name} copy` : view.name);
    setShared(view !== "new" && !asDuplicate && view.user_id === null);
    setShowBadge(view !== "new" && savedViewShowsBadge(view.config) === true);
    setDraft(structuredClone(view === "new" ? current : getViewSettings(view.config) ?? readViewSettings(view.config, defaults)));
    setError(null);
  };
  const save = async () => {
    if (!service || !editing || !target || !name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const result = await service.save({
        ...(editing === "new" || duplicate ? {} : { id: editing.id }),
        name: name.trim(),
        target_entity: target,
        user_id: service.sharedViewsOnly || shared || (editing !== "new" && !duplicate && editing.config.$seed_key) ? null : service.userId,
        config: {
          ...(editing !== "new" && !duplicate && editing.config.$seed_key ? {
            $seed_key: editing.config.$seed_key,
            ...(editing.config.$seed_scope ? { $seed_scope: editing.config.$seed_scope } : {}),
          } : {}),
          ...encodeViewConfig(draft),
          ...(service.configureBadges ? { $show_badge: [showBadge] } : {}),
        },
      }, expectedRevision.current);
      if (!controlled) setOverrides((previous) => ({ ...previous, [result.id]: result }));
      setEditing(null);
      applyView(result);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not save the view.",
      );
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!service?.remove || !deleting || !canDelete(deleting)) return;
    setSaving(true);
    setError(null);
    try {
      await service.remove(deleting.id, deleting, expectedRevision.current);
      if (!controlled) setRemovedIds((previous) => ({ ...previous, [deleting.id]: true }));
      setOverrides((previous) => {
        const next = { ...previous };
        delete next[deleting.id];
        return next;
      });
      setDeleting(undefined);
      if (active?.id === deleting.id && combined[0]?.id !== deleting.id && combined[0]) applyView(combined[0]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete the view.");
    } finally {
      setSaving(false);
    }
  };
  const ViewDialog = service?.Dialog ?? DefaultToolbarViewDialog;
  const ViewBadge = service?.ViewBadge;
  if (!views.length && !(service && target)) return null;
  return (
    <>
      <div
        className="flex w-max flex-nowrap items-center gap-2 pr-1"
        ref={hintRoot}
        aria-label="Views"
      >
        {combined.map((view, index) => {
          const apply = () => applyView(!reapplySelectedView && active?.id === view.id && index > 0 ? combined[0] : view);
          const chip = (
            <button
              data-shortcut-view={keyboardEnabled && index < 9 ? index + 1 : undefined}
              aria-keyshortcuts={keyboardEnabled && index < 9 ? String(index + 1) : undefined}
              type="button"
              aria-pressed={active?.id === view.id}
              data-saved-view-id={view.id}
              data-saved-view-name={view.name}
              data-saved-view-href={active?.id === view.id ? committedViewHref : undefined}
              className={cn(
                "relative inline-flex h-8 items-center rounded-full border px-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                toolbarControlStyles,
                active?.id === view.id ? toolbarControlSelectedStyles : toolbarControlUnselectedStyles,
              )}
              onPointerDown={service && target ? (event) => {
                if (event.button === 0) event.preventDefault();
              } : undefined}
              onClick={apply}
              onContextMenu={service && target ? (event) => {
                event.preventDefault();
                setContextViewId(view.id);
              } : undefined}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  apply();
                } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
                  if (!service || !target) return;
                  event.preventDefault();
                  setContextViewId(view.id);
                }
              }}
            >
              {view.name}
              {!hideShortcutHints && hints && keyboardEnabled && index < 9 && (
                <KeyboardShortcut
                  keys={[String(index + 1)]}
                  className="absolute -top-1 -right-1 z-10 [&_kbd]:min-h-4 [&_kbd]:min-w-4"
                />
              )}
              {ViewBadge && savedViewShowsBadge(view.config) !== false && <ViewBadge
                view={view}
                layout={keepViewLayout || active?.id === view.id
                  ? displayedViewLayout
                  : getViewSettings(view.config)?.layout ?? displayedViewLayout}
                count={countViewMatches && savedViewShowsBadge(view.config)
                  ? countViewMatches(readViewSettings(view.config, defaults, service?.filterUserId))
                  : undefined}
              />}
            </button>
          );
          if (!service || !target) return <React.Fragment key={view.id}>{chip}</React.Fragment>;
          return (
            <DropdownMenu key={view.id} open={contextViewId === view.id} onOpenChange={(open) => setContextViewId(open ? view.id : undefined)}>
              <DropdownMenuTrigger asChild>{chip}</DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {service.openInNewPane && <DropdownMenuItem onSelect={() => service.openInNewPane?.(view, readViewSettings(view.config, defaults, service.filterUserId ?? service.userId ?? undefined), committedViewHref)}>Open in new pane</DropdownMenuItem>}
                <DropdownMenuItem disabled={!canEdit(view)} onSelect={() => edit(view)}>Edit view</DropdownMenuItem>
                <DropdownMenuItem disabled={service.disabled} onSelect={() => edit(view, true)}>Duplicate view</DropdownMenuItem>
                <DropdownMenuItem disabled={!canDelete(view)} onSelect={() => { expectedRevision.current = service.revision; setError(null); setDeleting(view); }}>Delete view</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          );
        })}
        {service && target ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 rounded-full text-xs"
            disabled={service.disabled}
            onClick={() => edit("new")}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            New view
          </Button>
        ) : null}
      </div>
      <ViewDialog
        open={editing !== null}
        onClose={() => {
          if (!saving) setEditing(null);
        }}
        title={editing === "new" ? "New view" : duplicate ? "Duplicate view" : "Edit view"}
        description="Save the layout, filters, sorting, grouping and visible properties for this view."
        busy={saving}
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setEditing(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={saving || !name.trim()}
              onClick={() => void save()}
            >
              {saving ? "Saving…" : "Save view"}
            </Button>
          </>
        }
      >
          <div
            role="region"
            aria-label="View settings"
            className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-6 pb-4"
          >
            <label className="block space-y-1 text-sm">
              View name
              <Input
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Name this view"
              />
            </label>
            {!service?.sharedViewsOnly && !(editing && editing !== "new" && !duplicate && editing.config.$seed_key) && <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={shared}
                onCheckedChange={(checked) => setShared(checked === true)}
              />
              {service?.shareLabel ?? "Share with all admins"}
            </label>}
            {service?.configureBadges && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={showBadge} onCheckedChange={(checked) => setShowBadge(checked === true)} />
                Show a notification badge for this view
              </label>
            )}
            {renderEditor(draft, setDraft)}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </div>
      </ViewDialog>
      {deleting && <ViewDialog
        open
        onClose={() => { if (!saving) setDeleting(undefined); }}
        title="Delete view"
        description={`Delete “${deleting.name}”? This removes the saved configuration.`}
        busy={saving}
        footer={<>
          <Button type="button" variant="outline" disabled={saving} onClick={() => setDeleting(undefined)}>Cancel</Button>
          <Button type="button" variant="destructive" disabled={saving} onClick={() => void remove()}>Delete view</Button>
        </>}
      >
        {error && <p className="px-6 text-sm text-destructive" role="alert">{error}</p>}
      </ViewDialog>}
    </>
  );
}
