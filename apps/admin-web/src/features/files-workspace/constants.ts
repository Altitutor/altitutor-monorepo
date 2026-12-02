export const workspaceBucket = 'admin-workspace-files';
export const workspaceUploadLimit = 50 * 1024 * 1024;
export const filesWorkspaceKey = ['files-workspace'] as const;

export function workspaceFileHref(id: string) {
  return `/files/items/${encodeURIComponent(id)}`;
}

export function workspaceFolderHref(id: string | null) {
  return id ? `/files/folders/${encodeURIComponent(id)}` : '/files';
}

export function workspaceWorkbookHref(id: string) {
  return `/files/workbooks/${encodeURIComponent(id)}`;
}
