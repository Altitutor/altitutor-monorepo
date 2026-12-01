import {
  formatResourceTypeLabel,
  getResourceSubjectNavLabel,
  getResourceSubjectSlug,
  getTutorSearchTopicPath,
  getTutorTopicAncestors,
  parseSubjectQualifiedSearch,
  TUTOR_ENTITY_SEARCH_TYPES,
  type TutorSearchEntity,
  type TutorSearchPathTopic,
  type TutorSearchTopic,
  type TutorSubjectSummary,
} from '@altitutor/shared';
import type { Href } from 'expo-router';

import type { ResourceSubject } from '@/features/resources/resources-api';

type SearchSubject = Pick<ResourceSubject, 'id' | 'name' | 'short_name' | 'long_name' | 'curriculum'> & { color?: string | null };

type EntityScope = (typeof TUTOR_ENTITY_SEARCH_TYPES)[number];
export type SearchScope = 'pages' | EntityScope;

type Destination =
  | { href: Href; webPath?: never }
  | { href?: never; webPath: string };

export type BrowseCategory = 'subjects' | 'files';
export type SearchItemKind = 'page' | 'subject' | 'topic' | 'file' | 'flashcards' | 'class';

export type SearchItem = {
  id: string;
  title: string;
  detail?: string;
  keywords?: string[];
  kind?: SearchItemKind;
  parents?: string[];
  color?: string | null;
  drillsDown?: boolean;
  destination: Destination;
};

export const searchScopes: Record<SearchScope, string> = {
  pages: 'Pages',
  subjects: 'Subjects',
  topics: 'Topics',
  files: 'Files',
  flashcards: 'Flashcards',
  classes: 'Classes',
};

const allScopes = Object.keys(searchScopes) as SearchScope[];
const qualifiedScopes: SearchScope[] = ['topics', 'files', 'flashcards'];

export function toggleSearchScope(current: SearchScope[], scope?: SearchScope) {
  if (!scope) return allScopes;
  if (current.length === 0 || current.length === allScopes.length) return [scope];
  const next = current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope];
  return next.length ? next : allScopes;
}

export function getEffectiveSearchScopes(selected: SearchScope[], input: string): SearchScope[] {
  const scopes = selected.length ? selected : allScopes;
  return parseSubjectQualifiedSearch(input).mode === 'qualified'
    ? [...new Set([...scopes, ...qualifiedScopes])]
    : scopes;
}

const pages: SearchItem[] = [
  { id: 'home', title: 'Home', keywords: ['dashboard', 'updates', 'unlogged sessions'], destination: { href: '/' } },
  { id: 'classes', title: 'Classes', keywords: ['schedule', 'sessions'], destination: { href: '/classes' } },
  { id: 'documentation', title: 'Docs', keywords: ['documentation', 'policy', 'guides', 'notes'], destination: { href: '/documentation' } },
  { id: 'resources', title: 'Resources', keywords: ['subjects', 'topics', 'files'], destination: { href: '/resources' } },
  { id: 'settings', title: 'Settings', destination: { href: '/settings' } },
  { id: 'profile', title: 'My profile', keywords: ['account'], destination: { href: '/settings/profile' } },
  { id: 'pay-tier', title: 'Pay tier', keywords: ['pay', 'salary', 'wage'], destination: { webPath: '/pay-tier' } },
  { id: 'blockouts', title: 'Blockout dates', keywords: ['blockout', 'unavailable'], destination: { webPath: '/settings/blockouts' } },
];

function subjectHref(subjectId: string): Href {
  return { pathname: '/resource-subject/[subjectId]', params: { subjectId } };
}

function score(item: SearchItem, query: string): number {
  const title = item.title.toLowerCase();
  if (title === query) return 4;
  if (title.startsWith(query)) return 3;
  if (title.includes(query)) return 2;
  if ([item.detail, ...(item.keywords ?? [])].some((value) => value?.toLowerCase().includes(query))) return 1;
  return 0;
}

export function searchPages(input: string, subjects: SearchSubject[] = []): SearchItem[] {
  const subjectPages: SearchItem[] = subjects.map((subject) => ({
    id: `subject-page-${subject.id}`,
    title: getResourceSubjectNavLabel(subject),
    detail: subject.curriculum ?? undefined,
    kind: 'subject',
    parents: ['Resources'],
    color: subject.color,
    keywords: [subject.short_name, subject.name, subject.long_name].filter((value): value is string => Boolean(value)),
    destination: { href: subjectHref(subject.id) },
  }));
  const candidates = [...pages, ...subjectPages];
  const query = input.trim().toLowerCase();
  if (!query) return candidates;
  return candidates.filter((page) => score(page, query) > 0).sort((a, b) => score(b, query) - score(a, query));
}

export function browseHref(category: BrowseCategory, subjectId?: string, topicId?: string): Href {
  return { pathname: '/search/browse', params: { category, subjectId, topicId } };
}

export function topicLabel(topic: Pick<TutorSearchTopic, 'code' | 'name'>) {
  return [topic.code, topic.name].filter(Boolean).join(' ') || 'Topic';
}

export function resourceSearchItem(
  entity: TutorSearchEntity,
  topics: ReadonlyMap<string, TutorSearchPathTopic> = new Map(),
  category?: BrowseCategory,
): (SearchItem & { scope: EntityScope }) | null {
  if (entity.type === 'class') {
    const title = entity.data.short_name || entity.data.long_name || 'Class';
    return {
      scope: 'classes', id: entity.id, title, kind: 'class', parents: ['Classes'],
      color: entity.data.subject_color,
      detail: entity.data.long_name !== title ? entity.data.long_name || entity.data.subject_name || undefined : undefined,
      destination: { href: { pathname: '/class/[classId]', params: { classId: entity.id } } },
    };
  }
  if (entity.type === 'subject') {
    if (getResourceSubjectSlug(entity.data) === 'ucat') return null;
    return browseSubjectItem(entity.data, category ?? 'subjects');
  }

  const { subject } = entity.data;
  const folder = category ?? 'files';
  const parents = [searchScopes[folder], getResourceSubjectNavLabel(subject), ...getTutorSearchTopicPath(entity, topics).map(topicLabel)];
  if (entity.type === 'topic') {
    return {
      scope: 'topics', id: entity.id, title: topicLabel(entity.data), kind: 'topic', parents, color: subject.color, drillsDown: true,
      destination: { href: browseHref(folder, subject.id, entity.id) },
    };
  }
  if (entity.type === 'file') {
    const { code, filename, type } = entity.data;
    return browseFileItem({ id: entity.id, code, filename, type }, subject, parents);
  }

  const slug = getResourceSubjectSlug(subject);
  const { topic } = entity.data;
  if (!slug || !topic.code) return null;
  return {
    scope: 'flashcards', id: entity.id, title: 'Flashcards', kind: 'flashcards', parents, color: subject.color,
    destination: { webPath: `/resources/${encodeURIComponent(slug)}/${encodeURIComponent(topic.code)}/flashcards` },
  };
}

export function browseSubjectItem(subject: TutorSubjectSummary, category: BrowseCategory): SearchItem & { scope: 'subjects' } {
  return {
    scope: 'subjects', id: subject.id, title: getResourceSubjectNavLabel(subject), kind: 'subject',
    parents: [searchScopes[category]], color: subject.color, detail: subject.curriculum ?? undefined, drillsDown: true,
    destination: { href: browseHref(category, subject.id) },
  };
}

export function browseFileItem(file: { id: string; code: string; filename: string | null; type: string }, subject: TutorSubjectSummary, parents: string[]): SearchItem & { scope: 'files' } {
  return {
    scope: 'files', id: file.id, title: `${file.code} ${formatResourceTypeLabel(file.type)}`, kind: 'file',
    parents, color: subject.color, detail: file.filename ?? undefined,
    destination: { href: { pathname: '/resource-file/[fileId]', params: { fileId: file.id } } },
  };
}

export type BrowseTopic = TutorSearchPathTopic & { id: string; index: number | null };

export function browseTopics(
  rows: BrowseTopic[],
  currentTopicId: string | null,
  subject: TutorSubjectSummary,
  category: BrowseCategory,
  search: string,
): SearchItem[] {
  const tokens = search.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const results = rows.flatMap((topic) => {
    if (!topic.code || topic.id === currentTopicId) return [];
    const title = topicLabel(topic);
    if (!tokens.length && topic.parent_id !== currentTopicId) return [];
    if (!tokens.every((token) => title.toLowerCase().includes(token))) return [];

    const ancestors = getTutorTopicAncestors(byId, subject.id, topic.parent_id, topic.id);
    if (tokens.length && currentTopicId && !ancestors.some((ancestor) => ancestor.id === currentTopicId)) return [];
    if (tokens.length && !currentTopicId && topic.parent_id) {
      const root = ancestors.at(0);
      if (!root || byId.get(root.id)?.parent_id !== null) return [];
    }
    return [{
      code: topic.code,
      index: topic.index,
      item: {
        id: topic.id, title, kind: 'topic', color: subject.color, drillsDown: true,
        parents: [searchScopes[category], getResourceSubjectNavLabel(subject), ...ancestors.map(topicLabel)],
        destination: { href: browseHref(category, subject.id, topic.id) },
      } satisfies SearchItem,
    }];
  });
  return results.sort((a, b) => tokens.length
    ? a.code.localeCompare(b.code, undefined, { numeric: true })
    : (a.index ?? Infinity) - (b.index ?? Infinity) || a.code.localeCompare(b.code, undefined, { numeric: true })
  ).map(({ item }) => item);
}

export function groupSearchResults(
  scopes: SearchScope[],
  input: string,
  entities: TutorSearchEntity[],
  subjects?: SearchSubject[],
  topics?: ReadonlyMap<string, TutorSearchPathTopic>,
) {
  const query = input.trim().toLowerCase();
  const groups = new Map<SearchScope, SearchItem[]>();
  if (scopes.includes('pages')) groups.set('pages', searchPages(query, subjects));

  for (const entity of entities) {
    const item = resourceSearchItem(entity, topics);
    if (!item || !scopes.includes(item.scope)) continue;
    const group = groups.get(item.scope);
    if (group) group.push(item);
    else groups.set(item.scope, [item]);
  }

  return [...groups]
    .filter(([, items]) => items.length)
    .map(([scope, items]) => ({
      scope,
      items: query ? [...items].sort((a, b) => score(b, query) - score(a, query)) : items,
    }))
    .sort((a, b) => query ? score(b.items[0], query) - score(a.items[0], query) : 0);
}
