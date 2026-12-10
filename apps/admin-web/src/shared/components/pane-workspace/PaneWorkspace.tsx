"use client";

import { useRecordRecentPage } from "@/features/recently-viewed/useRecordRecentPage";

import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, Button } from '@altitutor/ui';
import { AlertTriangle, FileText, FolderKanban, PanelTop, X } from "lucide-react";
import { navItems } from "@/shared/constants/adminNavigation";
import { navLinkActiveStyles, navLinkInactiveStyles } from "@/shared/utils";
import { toast } from "sonner";
import { ResponsivePane } from "@/shared/hooks/usePanelMediaQuery";
import { GoHintsContext, PaletteModifierContext, type PaletteModifier } from "@/shared/shortcuts/context";
import { adminSidebarWidth, useAdminShell } from "@/shared/contexts/AdminShellContext";
import { useMobileMenu } from "@/shared/contexts/MobileMenuContext";
import {
  agentPaneRequestEvent, agentPaneSnapshotEvent, type PaneSnapshotRequest, type WorkspacePaneSnapshot, type AgentPaneTarget, openReferenceInPane, paneFrameAttribute, paneHref, paneRequestEvent,
  requestPane, withPaneCloseGate, type PaneRequest,
} from "./pane-routing";

const primary = "primary";
const minWidth = 305;
const dividerWidth = 8;

function minimumPaneWidth(index: number, count: number) {
  return minWidth + (index < count - 1 ? dividerWidth : 0);
}
const subscribe = () => () => {};
const isEmbedded = () => window.frameElement?.hasAttribute(paneFrameAttribute) ?? false;
export function useEmbeddedPane() {
  return useSyncExternalStore(subscribe, isEmbedded, () => false);
}
type Peer = { id: string; initial: string; href: string; title?: string; confirmed?: boolean };
type FrameMessage =
  | { action: "activate" | "ready" }
  | { action: "location"; href: string; title?: string }
  | { action: "shortcut-hints"; go: boolean; palette: PaletteModifier }
  | { action: "open"; href: string }
  | { action: "agent-open"; target: AgentPaneTarget }
  | { action: "back" | "close" };

function getShiftDestination(event: MouseEvent) {
  if (!event.shiftKey || event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey) return false;
  if (!(event.target instanceof Element)) return false;
  const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
  if (anchor?.origin === location.origin && paneHref(anchor.pathname + anchor.search + anchor.hash)) {
    return requestPane("open", anchor.pathname + anchor.search + anchor.hash);
  }
  const chip = event.target.closest<HTMLElement>("[data-mention][data-id][data-type]");
  if (chip?.dataset.id && chip.dataset.type) return openReferenceInPane(chip.dataset.type, chip.dataset.id);
  const rowHref = paneHref(event.target.closest<HTMLElement>("[data-pane-href]")?.dataset.paneHref);
  if (rowHref) return requestPane("open", rowHref);
  const record = event.target.closest<HTMLElement>("[data-record-type][data-record-id]");
  return Boolean(record?.dataset.recordId && record.dataset.recordType &&
    openReferenceInPane(record.dataset.recordType, record.dataset.recordId));

}

function currentRoute(pathname: string, search: string) {
  return paneHref(`${pathname}${search ? `?${search}` : ""}`) ?? "/dashboard";
}

function describePane(href: string, ready: boolean, doc: Document | null): WorkspacePaneSnapshot {
  const url = new URL(href, location.origin);
  const anchor = url.searchParams.get("paneSection");
  const message = url.pathname === "/messages" && url.searchParams.get("message");
  if (!ready || !doc || (!anchor && !message)) return { href, ready };
  const target = anchor ? doc.getElementById(anchor) : doc.querySelector(`[data-message-id="${CSS.escape(String(message))}"]`);
  const bounds = target?.getBoundingClientRect();
  return { href, ready, targetVisible: Boolean(bounds && bounds.height && bounds.bottom > 0 && bounds.top < doc.documentElement.clientHeight) };
}

function usePaneSection(href: string) {
  useEffect(() => {
    const anchor = new URL(href, location.origin).searchParams.get("paneSection");
    if (!anchor || !/^[a-z][a-z0-9-]{0,79}$/i.test(anchor)) return;
    const scroll = () => {
      const target = document.getElementById(anchor);
      if (!target?.getClientRects().length) return false;
      target.scrollIntoView({ block: "start" });
      return true;
    };
    if (scroll()) return;
    const observer = new MutationObserver(() => { if (scroll()) observer.disconnect(); });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["id", "hidden"] });
    const timeout = window.setTimeout(() => observer.disconnect(), 15000);
    return () => {
      observer.disconnect();
      window.clearTimeout(timeout);
    };
  }, [href]);
}

function usePaneTitle(href: string) {
  const [current, setCurrent] = useState<{ href: string; title?: string }>();
  useEffect(() => {
    const url = new URL(href, location.origin);
    const detail = url.pathname.split("/").filter(Boolean).length > 1 ||
      (url.pathname === "/email" && url.searchParams.has("conversation")) ||
      (url.pathname === "/messages" &&
        ["conversation", "contact", "group"].some((key) => url.searchParams.has(key)));
    const main = document.querySelector("[data-admin-main]");
    if (!detail || !main) return;
    const update = () => {
      const title = main.querySelector<HTMLElement>("[data-admin-page-header] [data-pane-title]")
        ?.dataset.paneTitle?.trim();
      setCurrent((previous) => previous?.href === href && previous.title === title
        ? previous
        : { href, title });
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(main, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-pane-title"] });
    return () => observer.disconnect();
  }, [href]);
  return current?.href === href ? current.title : undefined;
}

export function EmbeddedPaneEvents() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const href = currentRoute(pathname, search);
  const title = usePaneTitle(href);
  usePaneSection(href);
  const goHints = useContext(GoHintsContext);
  const paletteModifier = useContext(PaletteModifierContext);
  useEffect(() => {
    window.parent.postMessage(
      { adminPane: { action: "shortcut-hints", go: goHints, palette: paletteModifier } satisfies FrameMessage },
      location.origin,
    );
  }, [goHints, paletteModifier]);
  useEffect(() => {
    const send = (message: FrameMessage) => window.parent.postMessage({ adminPane: message }, location.origin);
    const activate = () => send({ action: "activate" });
    const handleRequest = (event: Event) => {
      const { action, href } = (event as CustomEvent<PaneRequest>).detail;
      const target = paneHref(href);
      if ((action === "navigate" || action === "replace" || action === "open") && !target) return;
      event.preventDefault();
      if (action === "open" && target) send({ action: "open", href: target });
      if (action === "close" || action === "back") withPaneCloseGate(() => send({ action }));
      if (target && action === "navigate") withPaneCloseGate(() => router.push(target));
      if (target && action === "replace") router.replace(target);
    };
    const agentOpen = (event: Event) => {
      const target = (event as CustomEvent<AgentPaneTarget>).detail;
      send({ action: "agent-open", target });
    };
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== window.parent) return;
      const command = event.data?.adminPaneCommand as PaneRequest | undefined;
      if (command?.action === "close") requestPane("close");
      if (command?.action === "back") requestPane("back");
      if (command?.action === "navigate" && paneHref(command.href)) requestPane("navigate", command.href);
      if (command?.action === "replace" && paneHref(command.href)) requestPane("replace", command.href);
    };
    const shift = (event: MouseEvent) => {
      if (getShiftDestination(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("message", receive);
    window.addEventListener(paneRequestEvent, handleRequest);
    window.addEventListener(agentPaneRequestEvent, agentOpen);
    document.addEventListener("pointerdown", activate, true);
    document.addEventListener("focusin", activate, true);
    window.addEventListener("click", shift, true);
    send({ action: "ready" });
    return () => {
      window.removeEventListener("message", receive);
      window.removeEventListener(paneRequestEvent, handleRequest);
      window.removeEventListener(agentPaneRequestEvent, agentOpen);
      document.removeEventListener("pointerdown", activate, true);
      document.removeEventListener("focusin", activate, true);
      window.removeEventListener("click", shift, true);
    };
  }, [router]);
  useEffect(() => {
    window.parent.postMessage(
      { adminPane: { action: "location", href, title } satisfies FrameMessage },
      location.origin,
    );
  }, [href, title]);
  return null;
}

function initialPeers(search: URLSearchParams): Peer[] {
  return search.getAll("pane").slice(0, 3).flatMap((value, index) => {
    const href = paneHref(value);
    return href ? [{ id: `linked-${index}`, href, initial: href }] : [];
  });
}

function paneTitle(href: string) {
  const names: Record<string, string> = { dashboard: "Home", sessions: "Sessions" };
  const segment = href.split(/[/?#]/)[1] || "dashboard";
  return names[segment] ?? segment.replaceAll("-", " ").replace(/^./, (letter) => letter.toUpperCase());
}

const paneIcons = { issues: AlertTriangle, projects: FolderKanban, documents: FileText, notes: FileText };

export function PaneWorkspace({
  children, tabsTarget, onActivePathChange, onPeerGoHintsChange, onPeerPaletteChange,
}: {
  children: ReactNode;
  tabsTarget: HTMLDivElement | null;
  onActivePathChange?: (pathname: string) => void;
  onPeerGoHintsChange?: (visible: boolean) => void;
  onPeerPaletteChange?: (modifier: PaletteModifier) => void;
}) {
  const router = useRouter();
  const { close: closeMobileMenu } = useMobileMenu();
  const { sidebarCollapsed, collapseSidebar } = useAdminShell();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const mainHref = currentRoute(pathname, search);
  const mainTitle = usePaneTitle(mainHref);
  usePaneSection(mainHref);
  const params = new URLSearchParams(search);
  const [mainOpen, setMainOpen] = useState(() => params.get("hidePrimaryPane") !== "1");
  const [peers, setPeers] = useState(() => initialPeers(params).slice(0, mainOpen ? 2 : 3));
  const visibleIds = [...(mainOpen ? [primary] : []), ...peers.map((peer) => peer.id)];
  const [active, setActive] = useState(() => visibleIds[Number(params.get("activePane"))] ?? visibleIds[0] ?? primary);
  const [agentRequest, setAgentRequest] = useState<(AgentPaneTarget & { source: string }) | null>(null);
  const replaceForAgent = useRef<(id: string, request: AgentPaneTarget & { source: string }) => void>(() => {});
  const [goHintPane, setGoHintPane] = useState<string | null>(null);
  const [paletteHint, setPaletteHint] = useState<{ id: string; modifier: PaletteModifier } | null>(null);
  const restoreFocus = useRef(false);
  const [weights, setWeights] = useState<Record<string, number>>({});
  const [width, setWidth] = useState(0);
  const [rowWidth, setRowWidth] = useState(0);
  const frameRefs = useRef(new Map<string, HTMLIFrameElement>());
  const readyFrames = useRef(new Set<string>());
  const histories = useRef(new Map<string, string[]>());
  const pendingReplace = useRef(new Set<string>());
  const closePane = useRef<(id: string) => void>(() => {});
  const host = useRef<HTMLDivElement>(null);
  const requiredWidth = visibleIds.length * minWidth + Math.max(0, visibleIds.length - 1) * dividerWidth;
  const shouldContractSidebar = visibleIds.length > 1 && rowWidth >= 768 &&
    rowWidth - adminSidebarWidth.expanded - 8 < requiredWidth;
  const sidebarWidth = rowWidth >= 768
    ? adminSidebarWidth[sidebarCollapsed ? "collapsed" : "expanded"]
    : 0;
  const narrow = rowWidth > 0 && visibleIds.length > 1 && rowWidth - sidebarWidth - 8 < requiredWidth;
  const previousContraction = useRef(false);
  useLayoutEffect(() => {
    if (shouldContractSidebar && !previousContraction.current) collapseSidebar();
    previousContraction.current = shouldContractSidebar;
  }, [shouldContractSidebar, collapseSidebar]);
  const hrefForPane = (id: string) => id === primary ? mainHref : peers.find((peer) => peer.id === id)?.href ?? mainHref;
  const activeHref = hrefForPane(active);
  const activePath = activeHref.split(/[?#]/)[0];
  useRecordRecentPage(active, activeHref, paneTitle(activeHref));
  useEffect(() => onActivePathChange?.(activePath), [activePath, onActivePathChange]);
  useEffect(() => onPeerGoHintsChange?.(goHintPane === active), [goHintPane, active, onPeerGoHintsChange]);
  useEffect(() => onPeerPaletteChange?.(paletteHint?.id === active ? paletteHint.modifier : null), [paletteHint, active, onPeerPaletteChange]);
  useEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    document.getElementById(`workspace-${narrow ? "tab" : "pane"}-${active}`)?.focus();
  }, [peers, active, mainOpen, narrow]);
  useEffect(() => {
    if (!narrow || !tabsTarget) return;
    document.getElementById(`workspace-tab-${active}`)?.parentElement?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [active, narrow, tabsTarget, mainTitle, peers]);
  const state = { active, peers, mainOpen, visibleIds, mainHref };
  const latest = useRef(state);
  latest.current = state;

  useLayoutEffect(() => {
    const node = host.current;
    const row = node?.closest("[data-admin-workspace-row]");
    if (!node || !row) return;
    const measure = () => {
      setWidth(node.clientWidth);
      setRowWidth(row.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  function canReachPeer(id: string) {
    return readyFrames.current.has(id) &&
      Boolean(frameRefs.current.get(id)?.contentDocument?.querySelector("[data-admin-embedded-pane]"));
  }

  function send(id: string, command: PaneRequest) {
    frameRefs.current.get(id)?.contentWindow?.postMessage({ adminPaneCommand: command }, location.origin);
  }

  function workspaceUrl(href: string, snapshot = latest.current) {
    const url = new URL(href, location.origin);
    snapshot.peers.forEach((peer) => url.searchParams.append("pane", peer.href));
    if (!snapshot.mainOpen) url.searchParams.set("hidePrimaryPane", "1");
    const selected = snapshot.visibleIds.indexOf(snapshot.active);
    if (selected > 0) url.searchParams.set("activePane", String(selected));
    return url.pathname + url.search + url.hash;
  }

  useEffect(() => {
    if (visibleIds.length === 0) {
      setMainOpen(true);
      setActive(primary);
      return;
    }
    // An Agent turn can update the primary chat URL and open a peer in one
    // tick. Keep that current route while serializing the new pane state.
    const url = workspaceUrl(currentRoute(location.pathname, location.search.slice(1)) + location.hash);
    if (url !== location.pathname + location.search + location.hash) {
      window.history.replaceState(window.history.state, "", url);
    }
  // The current serialized routes and active pane fully describe the URL.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mainHref, mainOpen, peers, active]);

  const lastMain = useRef(mainHref);
  useEffect(() => {
    if (lastMain.current === mainHref) return;
    if (!pendingReplace.current.delete(primary)) {
      histories.current.set(primary, [...(histories.current.get(primary) ?? []), lastMain.current]);
    }
    lastMain.current = mainHref;
  }, [mainHref]);

  useEffect(() => {
    function open(href: string) {
      const snapshot = latest.current;
      if (snapshot.visibleIds.length === 3) {
        toast.info("Close a pane before opening another.");
        return;
      }
      const id = crypto.randomUUID();
      setPeers((current) => [...current, { id, href, initial: href }]);
      setActive(id);
    }
    function paneHasFocus(id: string) {
      const focused = document.activeElement;
      return focused?.getAttribute("data-close-workspace-tab") === id ||
        document.getElementById(`workspace-pane-${id}`)?.contains(focused) === true;
    }
    function close(id: string, preserveFocus = paneHasFocus(id)) {
      const snapshot = latest.current;
      if (snapshot.visibleIds.length <= 1) return;
      const index = snapshot.visibleIds.indexOf(id);
      const remaining = snapshot.visibleIds.filter((key) => key !== id);
      if (id === primary) setMainOpen(false);
      else setPeers((current) => current.filter((peer) => peer.id !== id));
      histories.current.delete(id);
      readyFrames.current.delete(id);
      if (preserveFocus) restoreFocus.current = true;
      if (snapshot.active === id) setActive(remaining[Math.min(index, remaining.length - 1)]);
    }
    closePane.current = (id) => {
      if (id === primary) {
        const preserveFocus = paneHasFocus(id);
        withPaneCloseGate(() => close(id, preserveFocus));
      } else if (canReachPeer(id)) send(id, { action: "close" });
      else close(id);
    };
    function navigate(id: string, href: string, replace = false) {
      if (id === primary) {
        const run = () => {
          if (replace && href !== latest.current.mainHref) pendingReplace.current.add(primary);
          const url = workspaceUrl(href);
          if (replace) router.replace(url);
          else router.push(url);
        };
        if (replace) run();
        else withPaneCloseGate(run);
      } else if (canReachPeer(id)) {
        send(id, { action: replace ? "replace" : "navigate", href });
      } else {
        setPeers((current) => current.map((peer) => peer.id === id ? { ...peer, initial: href, href, title: undefined, confirmed: false } : peer));
      }
    }
    function openForAgent(source: string, target: AgentPaneTarget) {
      const href = paneHref(target?.href);
      if (!href || typeof target.title !== "string") return;
      const snapshot = latest.current;
      const destination = new URL(href, location.origin);
      const existing = snapshot.visibleIds.find((id) => {
        const pane = id === primary ? snapshot.mainHref : snapshot.peers.find((peer) => peer.id === id)?.href;
        return pane && (pane === href || (!destination.search && !destination.hash &&
          new URL(pane, location.origin).pathname === destination.pathname));
      });
      if (existing) {
        setActive(existing);
      } else if (snapshot.visibleIds.length >= 3) {
        setAgentRequest({ href, title: target.title.slice(0, 160), source });
      } else {
        open(href);
      }
    }
    replaceForAgent.current = (id, pending) => {
      setAgentRequest(null);
      const snapshot = latest.current;
      if (snapshot.visibleIds.length < 3) openForAgent(pending.source, pending);
      else if (id !== pending.source && snapshot.visibleIds.includes(id)) {
        setActive(id);
        navigate(id, pending.href);
      }
    };
    const agentOpen = (event: Event) => openForAgent(primary, (event as CustomEvent<AgentPaneTarget>).detail);
    function back(id: string) {
      const href = histories.current.get(id)?.pop();
      if (!href) return;
      pendingReplace.current.add(id);
      navigate(id, href, true);
    }
    const request = (event: Event) => {
      const { action, href, source } = (event as CustomEvent<PaneRequest>).detail;
      const target = paneHref(href);
      if ((action === "open" || action === "navigate" || action === "replace") && !target) return;
      const id = source === "primary" ? primary : latest.current.active;
      event.preventDefault();
      if (action === "open" && target) open(target);
      if ((action === "navigate" || action === "replace") && target) navigate(id, target, action === "replace");
      if (action === "close") closePane.current(id);
      if (action === "back") {
        if (id !== primary) send(id, { action });
        else withPaneCloseGate(() => back(id));
      }
    };
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin) return;
      const id = [...frameRefs.current].find(([, frame]) => frame.contentWindow === event.source)?.[0];
      const message = event.data?.adminPane as FrameMessage | undefined;
      if (!id || !message) return;
      if (message.action === "ready") readyFrames.current.add(id);
      if (message.action === "activate") setActive(id);
      if (message.action === "shortcut-hints") {
        setGoHintPane((current) => message.go ? id : current === id ? null : current);
        setPaletteHint((current) => message.palette ? { id, modifier: message.palette } : current?.id === id ? null : current);
      }
      if (message.action === "close") close(id);
      if (message.action === "back") back(id);
      if (message.action === "agent-open") openForAgent(id, message.target);
      if (message.action === "open") {
        const href = paneHref(message.href);
        if (href) open(href);
      }
      if (message.action === "location") {
        const href = paneHref(message.href);
        const peer = latest.current.peers.find((value) => value.id === id);
        if (!href || !peer) return;
        const title = typeof message.title === "string" ? message.title : undefined;
        if (peer.href === href && peer.title === title && peer.confirmed) return;
        if (peer.href !== href && !pendingReplace.current.delete(id)) {
          histories.current.set(id, [...(histories.current.get(id) ?? []), peer.href]);
        }
        setPeers((current) => current.map((value) => value.id === id ? { ...value, href, title, confirmed: true } : value));
      }
    };
    const click = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      const sidebarHref = link?.closest("[data-admin-sidebar], #admin-mobile-sidebar") &&
        link.origin === location.origin && paneHref(link.pathname + link.search + link.hash);
      const handled = getShiftDestination(event) ||
        (!event.defaultPrevented && event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey &&
          sidebarHref && requestPane("navigate", sidebarHref));
      if (!handled) return;
      if (sidebarHref) closeMobileMenu();
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener(paneRequestEvent, request);
    const snapshotPanes = (event: Event) => {
      const request = (event as CustomEvent<PaneSnapshotRequest>).detail;
      const source = request.source === window ? primary : [...frameRefs.current]
        .find(([, frame]) => frame.contentWindow === request.source)?.[0];
      if (!source) return;
      const snapshot = latest.current;
      request.respond([
        ...(source !== primary && snapshot.mainOpen ? [describePane(snapshot.mainHref, true, document)] : []),
        ...snapshot.peers.filter(({ id }) => id !== source).map(({ id, href, confirmed }) =>
          describePane(href, Boolean(confirmed), frameRefs.current.get(id)?.contentDocument ?? null)),
      ]);
    };
    window.addEventListener(agentPaneRequestEvent, agentOpen);
    window.addEventListener(agentPaneSnapshotEvent, snapshotPanes);
    window.addEventListener("message", receive);
    window.addEventListener("click", click, true);
    return () => {
      window.removeEventListener(paneRequestEvent, request);
      window.removeEventListener(agentPaneRequestEvent, agentOpen);
      window.removeEventListener(agentPaneSnapshotEvent, snapshotPanes);
      window.removeEventListener("message", receive);
      window.removeEventListener("click", click, true);
    };
  // The listeners consult the latest workspace state through a ref.
  }, [router, closeMobileMenu]);

  function resize(index: number, delta: number, startLeft: number, startRight: number) {
    const left = visibleIds[index];
    const right = visibleIds[index + 1];
    const minimumLeft = minimumPaneWidth(index, visibleIds.length);
    const minimumRight = minimumPaneWidth(index + 1, visibleIds.length);
    const newLeft = Math.max(minimumLeft, Math.min(startLeft + startRight - minimumRight, startLeft + delta));
    setWeights((current) => ({ ...current, [left]: newLeft, [right]: startLeft + startRight - newLeft }));
  }

  function renderPane(id: string, href: string, content: ReactNode) {
    const index = visibleIds.indexOf(id);
    const label = paneTitle(href);
    const hidden = index < 0 || (narrow && id !== active);
    return (
      <div key={id} hidden={hidden} style={{
        flex: `${weights[id] ?? width / visibleIds.length} 1 0`,
        minWidth: !narrow && index >= 0 && visibleIds.length > 1 ? minimumPaneWidth(index, visibleIds.length) : undefined,
      }}
        className={hidden ? "hidden" : "flex min-h-0 min-w-0"}>
        <section
          aria-label={`${label} pane`}
          id={`workspace-pane-${id}`}
          tabIndex={-1}
          role={narrow ? "tabpanel" : undefined}
          aria-labelledby={narrow ? `workspace-tab-${id}` : undefined}
          data-shortcut-pane
          data-admin-active-pane={active === id ? "true" : undefined}
          onPointerDownCapture={() => setActive(id)}
          onFocusCapture={() => setActive(id)}
          className={`relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border bg-background ${active === id && visibleIds.length > 1 ? "border-primary/60" : "border-border"}`}
        >
          {!narrow && visibleIds.length > 1 && (
            <button type="button" aria-label={`Close ${label} pane`}
              onClick={() => closePane.current(id)}
              className="absolute left-0 top-0 z-20 grid size-6 place-items-center rounded-br-lg border-b border-r bg-card text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-ring">
              <X className="size-3.5" aria-hidden />
            </button>
          )}
          {content}
        </section>
        {!narrow && index >= 0 && index < visibleIds.length - 1 && (
          <div role="separator" tabIndex={0} aria-label="Resize adjacent panes" aria-orientation="vertical"
            className="w-2 shrink-0 cursor-col-resize touch-none rounded-sm hover:bg-muted focus-visible:bg-muted"
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
              const left = event.currentTarget.parentElement;
              const right = left?.nextElementSibling;
              if (!left || !right) return;
              event.preventDefault();
              resize(index, event.key === "ArrowLeft" ? -24 : 24, left.clientWidth, right.clientWidth);
            }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              const divider = event.currentTarget;
              const left = divider.parentElement;
              const right = left?.nextElementSibling;
              if (!left || !right) return;
              const start = event.clientX;
              const leftWidth = left.clientWidth;
              const rightWidth = right.clientWidth;
              divider.setPointerCapture(event.pointerId);
              const move = (pointer: PointerEvent) => resize(index, pointer.clientX - start, leftWidth, rightWidth);
              const stop = () => divider.removeEventListener("pointermove", move);
              divider.addEventListener("pointermove", move);
              divider.addEventListener("lostpointercapture", stop, { once: true });
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col px-1 pb-1" data-admin-pane-workspace>
      <AlertDialog open={Boolean(agentRequest)} onOpenChange={(open) => { if (!open) setAgentRequest(null); }}>
        {agentRequest && (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Open {agentRequest.title} alongside Agent?</AlertDialogTitle>
              <AlertDialogDescription>All three panes are open. Choose a pane to close and replace.</AlertDialogDescription>
            </AlertDialogHeader>
            <div className="grid gap-2">
              {visibleIds.filter((id) => id !== agentRequest.source).map((id) => {
                const peer = peers.find((pane) => pane.id === id);
                const title = id === primary ? mainTitle ?? paneTitle(mainHref) : peer?.title ?? paneTitle(peer?.href ?? "");
                return <Button key={id} type="button" variant="outline" className="justify-start"
                  onClick={() => replaceForAgent.current(id, agentRequest)}>Replace {title}</Button>;
              })}
            </div>
            <AlertDialogFooter><AlertDialogCancel>Keep all panes</AlertDialogCancel></AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
      {narrow && tabsTarget && createPortal(
        <div role="tablist" aria-label="Open panes" className="flex h-full min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {visibleIds.map((id, index) => {
            const href = hrefForPane(id);
            const root = href.split(/[/?#]/)[1];
            const item = navItems.find((entry) => entry.type !== "heading" &&
              (entry.href === `/${root}` || entry.children?.some((child) => child.href === `/${root}`)));
            const Icon = paneIcons[root as keyof typeof paneIcons] ?? (item?.type !== "heading" ? item?.icon : undefined) ?? PanelTop;
            const label = (id === primary ? mainTitle : peers.find((peer) => peer.id === id)?.title) || paneTitle(href);
            return (
              <div key={id} className={`group flex shrink-0 items-center rounded-lg transition-colors ${id === active ? `${navLinkActiveStyles} text-foreground` : `${navLinkInactiveStyles} text-muted-foreground hover:text-foreground`}`}>
                <button id={`workspace-tab-${id}`} type="button" role="tab"
                  title={label} aria-selected={id === active} aria-controls={`workspace-pane-${id}`} tabIndex={id === active ? 0 : -1}
                  className="flex max-w-44 items-center gap-2 rounded-lg px-2 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => setActive(id)}
                  onKeyDown={(event) => {
                    const count = visibleIds.length;
                    const next = event.key === "Home" ? 0 : event.key === "End" ? count - 1
                      : event.key === "ArrowLeft" ? (index - 1 + count) % count
                      : event.key === "ArrowRight" ? (index + 1) % count : null;
                    if (next === null) return;
                    event.preventDefault();
                    const nextId = visibleIds[next];
                    setActive(nextId);
                    document.getElementById(`workspace-tab-${nextId}`)?.focus();
                  }}>
                  <Icon className="size-4 shrink-0" aria-hidden />
                  <span className="truncate">{label}</span>
                </button>
                <button type="button" data-close-workspace-tab={id} aria-label={`Close ${label} tab`} onClick={() => closePane.current(id)}
                  className="mr-1 rounded p-1 hover:bg-background focus-visible:ring-2 focus-visible:ring-ring">
                  <X className="size-3.5" aria-hidden />
                </button>
              </div>
            );
          })}
        </div>, tabsTarget,
      )}
      <div ref={host} className="flex min-h-0 min-w-0 flex-1">
        {renderPane(primary, mainHref, <ResponsivePane className="min-h-0 flex-1 overflow-hidden">{children}</ResponsivePane>)}
        {peers.map((peer) => renderPane(peer.id, peer.href,
          <iframe
            ref={(frame) => { if (frame) frameRefs.current.set(peer.id, frame); else frameRefs.current.delete(peer.id); }}
            data-admin-pane-frame
            title={`${paneTitle(peer.href)} pane content`}
            src={peer.initial}
            onLoad={(event) => {
              if (!event.currentTarget.contentDocument?.querySelector("[data-admin-embedded-pane]")) {
                readyFrames.current.delete(peer.id);
              }
            }}
            className="min-h-0 w-full flex-1 border-0"
          />,
        ))}
      </div>
    </div>
  );
}
