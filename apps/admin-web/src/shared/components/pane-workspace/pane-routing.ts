import { messagesDestination } from "@/features/messages/lib/messages-destination";
export type AgentPaneTarget = { href: string; title: string };
export const agentPaneRequestEvent = "admin-agent-pane-request";

export type PaneAction = "navigate" | "replace" | "open" | "back" | "close";
export type PaneRequest = { action: PaneAction; href?: string; source?: "primary" };
export const paneRequestEvent = "admin-pane-request";
export const paneCloseEvent = "admin-pane-before-navigation";
export const paneFrameAttribute = "data-admin-pane-frame";
export const workspaceShortcutEvent = "admin-workspace-shortcut";
export type WorkspaceShortcut = "palette" | "left";

export function forwardWorkspaceShortcut(shortcut: WorkspaceShortcut) {
  if (!window.frameElement?.hasAttribute(paneFrameAttribute)) return false;
  window.parent.dispatchEvent(new CustomEvent(workspaceShortcutEvent, { detail: shortcut }));
  return true;
}

export function paneHref(value: unknown) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return null;
  const url = new URL(value, "https://admin.invalid");
  if (url.origin !== "https://admin.invalid" || !/^\/[a-z][a-z0-9-]*(?:\/|$)/.test(url.pathname)) return null;
  if (/^\/(api|login|logout|auth|forgot-password|reset-password)(\/|$)/.test(url.pathname)) return null;
  url.searchParams.delete("pane");
  url.searchParams.delete("activePane");
  url.searchParams.delete("hidePrimaryPane");
  return `${url.pathname}${url.search}${url.hash}`;
}

export function requestPane(action: PaneAction, href?: string, source?: "primary") {
  if (typeof window === "undefined") return false;
  return !window.dispatchEvent(
    new CustomEvent<PaneRequest>(paneRequestEvent, { cancelable: true, detail: { action, href, source } }),
  );
}

const paths: Record<string, string> = {
  student: "students", parent: "parents", staff: "staff", class: "classes",
  session: "sessions", invoice: "invoices", subject: "subjects", topic: "topics",
  "admin-shift": "admin-shifts", adminShift: "admin-shifts",
  issue: "issues", task: "tasks", project: "projects", note: "documents",
  document: "documents", file: "files", "workspace-file": "files/items", workbook: "files/workbooks", database: "files/databases",
};

export function paneRecordHref(type: string, id: string) {
  const root = Object.hasOwn(paths, type) ? paths[type] : undefined;
  return root ? `/${root}/${encodeURIComponent(id)}` : undefined;
}

export function requestAgentPane(target: AgentPaneTarget) {
  window.dispatchEvent(new CustomEvent(agentPaneRequestEvent, { detail: target }));
}

export function openReferenceInPane(type: string, id: string, href?: string, action: "open" | "navigate" = "open") {
  if (href && requestPane(action, href)) return true;
  const route = paneRecordHref(type, id);
  if (route) return requestPane(action, route);
  if (!["message", "email", "tutor-log", "tutorLog"].includes(type)) return false;
  void fetch(`/api/entity-references/${encodeURIComponent(type)}/${encodeURIComponent(id)}`)
    .then(async (response) => {
      if (!response.ok) return;
      const details = await response.json() as {
        href?: string;
        destination?: { kind: string; id: string; query?: string };
      };
      const target = details.destination;
      const route = details.href ?? (target?.kind === "messages"
        ? `/messages?${target.query ?? messagesDestination({ kind: "contact", contactId: target.id }).query}`
        : target?.kind === "email" ? `/email/${encodeURIComponent(target.id)}${target.query ? `?${target.query}` : ""}` : undefined);
      if (route) requestPane(action, route);
    })
    .catch(() => undefined);
  return true;
}

export function withPaneCloseGate(run: () => void) {
  const event = new CustomEvent(paneCloseEvent, { cancelable: true, detail: run });
  if (window.dispatchEvent(event)) run();
}


export type WorkspacePaneSnapshot = { href: string; ready: boolean; targetVisible?: boolean };
export const agentPaneSnapshotEvent = "admin-agent-pane-snapshot";
export type PaneSnapshotRequest = {
  source: Window;
  respond: (panes: WorkspacePaneSnapshot[]) => void;
};

export function getOtherWorkspacePanes(): WorkspacePaneSnapshot[] {
  let panes: WorkspacePaneSnapshot[] = [];
  const host = window.frameElement?.hasAttribute(paneFrameAttribute) ? window.parent : window;
  host.dispatchEvent(new CustomEvent<PaneSnapshotRequest>(agentPaneSnapshotEvent, {
    detail: { source: window, respond: (snapshot) => { panes = snapshot; } },
  }));
  return panes;
}
