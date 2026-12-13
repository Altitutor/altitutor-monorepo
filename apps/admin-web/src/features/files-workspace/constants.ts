export const workspaceBucket = 'admin-workspace-files';
export const workspaceUploadLimit = 50 * 1024 * 1024;
export const filesWorkspaceKey = ['files-workspace'] as const;
export const movableWorkspaceItemKinds = ['file', 'document', 'database', 'workbook', 'form'] as const;
export const trashWorkspaceItemKinds = ['file', 'database', 'workbook', 'form'] as const;
export type MovableWorkspaceItemKind = typeof movableWorkspaceItemKinds[number];
export type WorkspaceItemKind = MovableWorkspaceItemKind;

export function isMovableWorkspaceItemKind(kind: unknown): kind is MovableWorkspaceItemKind {
  return movableWorkspaceItemKinds.some((value) => value === kind);
}

export function isWorkspaceItemKind(kind: unknown): kind is WorkspaceItemKind {
  return isMovableWorkspaceItemKind(kind);
}

export function workspaceFileHref(id: string) {
  return `/files/items/${encodeURIComponent(id)}`;
}

export function workspaceFolderHref(id: string | null) {
  return id ? `/files/folders/${encodeURIComponent(id)}` : '/files';
}

export function workspaceRevealFileHref(fileId: string, folderId: string | null, deleted = false) {
  const query = new URLSearchParams({ reveal: fileId });
  if (deleted) query.set('trash', 'true');
  return `${workspaceFolderHref(folderId)}?${query}`;
}

export function workspaceDatabaseHref(id: string) {
  return `/files/databases/${encodeURIComponent(id)}`;
}

export function workspaceWorkbookHref(id: string) {
  return `/files/workbooks/${encodeURIComponent(id)}`;
}

export function workspaceFormHref(formId: string) {
  return `/files/forms/${encodeURIComponent(formId)}`;
}

export function workspaceFormResponsesHref(formId: string) {
  return `${workspaceFormHref(formId)}/responses`;
}

export const filesFormsHref = '/files?kind=form';
