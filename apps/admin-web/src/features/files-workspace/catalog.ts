import { isWorkspaceItemKind, type WorkspaceItemKind } from './constants';

export type WorkspaceCatalogKind = WorkspaceItemKind | 'folder';
export type WorkspaceSortField = 'name' | 'created_at' | 'updated_at';
export type WorkspaceSort = { field: WorkspaceSortField; direction: 'asc' | 'desc' };
export type WorkspaceGroup = Exclude<WorkspaceSortField, 'name'> | 'kind';
export type WorkspaceProperty = WorkspaceSortField | 'topics';
export type WorkspaceTopicLabel = { id: string; name: string };

export const defaultWorkspaceSort: WorkspaceSort = { field: 'name', direction: 'asc' };
export const workspaceProperties = [
  { key: 'name', label: 'Name', visibleByDefault: true },
  { key: 'created_at', label: 'Date added' },
  { key: 'updated_at', label: 'Date modified', visibleByDefault: true },
  { key: 'topics', label: 'Topics' },
] satisfies { key: WorkspaceProperty; label: string; visibleByDefault?: boolean }[];
export const defaultWorkspaceProperties = ['name', 'updated_at'];
export const workspaceGroupOptions = [
  { key: 'kind', label: 'Type' },
  { key: 'updated_at', label: 'Last modified' },
  { key: 'created_at', label: 'Date added' },
];

export const noLinkedTopics = 'no-linked-topics';
export const anyLinkedTopic = 'any-linked-topic';
const topicId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export function normalizeWorkspaceFilters(filters: Record<string, unknown[]>) {
  const kinds = filters.kind;
  if (!kinds?.includes('form-responses')) return filters;
  return { ...filters, kind: [...new Set(kinds.map((kind) => kind === 'form-responses' ? 'form' : kind))] };
}

export function readWorkspaceFilters(filters: Record<string, unknown[]>) {
  const topics = filters.topics ?? [];
  return {
    kinds: (normalizeWorkspaceFilters(filters).kind ?? []).filter(
      (kind): kind is WorkspaceCatalogKind => kind === 'folder' || isWorkspaceItemKind(kind),
    ),
    includeUnlinked: topics.includes(noLinkedTopics),
    includeLinked: topics.includes(anyLinkedTopic),
    topicIds: topics.filter((id): id is string => typeof id === 'string' && topicId.test(id)),
  };
}
export type WorkspaceFilters = ReturnType<typeof readWorkspaceFilters>;

export function workspaceSortField(field?: string | null): WorkspaceSortField {
  return field === 'created_at' || field === 'updated_at' ? field : 'name';
}

export function workspaceGroup(field?: string | null): WorkspaceGroup | null {
  return field === 'kind' || field === 'created_at' || field === 'updated_at' ? field : null;
}

const shortDate = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short' });
const shortTime = new Intl.DateTimeFormat('en-AU', { hour: 'numeric', minute: '2-digit', hour12: true });
const fullDate = new Intl.DateTimeFormat('en-AU', { dateStyle: 'long', timeStyle: 'short' });

export function workspaceDateLabel(value: string, now = new Date()) {
  const date = new Date(value);
  return date.toDateString() === now.toDateString()
    ? shortTime.format(date).replace(/\s+/g, ' ').toLowerCase()
    : shortDate.format(date);
}

export function workspaceDateTitle(value: string) {
  return fullDate.format(new Date(value));
}

export const workspaceDateGroups = ['Today', 'Yesterday', 'Previous 7 days', 'Previous 30 days', 'Earlier', 'No date'];

export function workspaceDateGroup(value: string | null, now = new Date()) {
  if (!value) return workspaceDateGroups[5]!;
  const date = new Date(value);
  const day = (local: Date) => Date.UTC(local.getFullYear(), local.getMonth(), local.getDate());
  const difference = (day(now) - day(date)) / 86_400_000;
  const index = difference <= 0 ? 0 : difference === 1 ? 1 : difference <= 7 ? 2 : difference <= 30 ? 3 : 4;
  return workspaceDateGroups[index]!;
}

export function canPreviewWorkspaceImage(mime: string | null, size: number | null) {
  return !!mime && /^image\/(?:png|jpeg|gif|webp|avif)$/i.test(mime) && !!size && size <= 8 * 1024 * 1024;
}
