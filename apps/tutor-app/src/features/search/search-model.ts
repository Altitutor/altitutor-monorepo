import {
  formatResourceTypeLabel,
  getResourceSubjectNavLabel,
  getResourceSubjectSlug,
  getTutorSearchTopicPath,
  parseSubjectQualifiedSearch,
  TUTOR_ENTITY_SEARCH_TYPES,
  type TutorSearchEntity,
  type TutorSearchPathTopic,
  type TutorSearchTopic,
} from '@altitutor/shared';
import type { Href } from 'expo-router';

import type { ResourceSubject } from '@/features/resources/resources-api';

type SearchSubject = Pick<ResourceSubject, 'id' | 'name' | 'short_name' | 'long_name' | 'curriculum'> & { color?: string | null };

type EntityScope = (typeof TUTOR_ENTITY_SEARCH_TYPES)[number];
export type SearchScope = 'pages' | EntityScope;

type Destination =
  | { href: Href; webPath?: never }
  | { href?: never; webPath: string };

export type SearchItemKind = 'page' | 'subject' | 'topic' | 'file' | 'flashcards' | 'class';

export type SearchItem = {
  id: string;
  title: string;
  detail?: string;
  keywords?: string[];
  kind?: SearchItemKind;
  parents?: string[];
  color?: string | null;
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

export function topicLabel(topic: Pick<TutorSearchTopic, 'code' | 'name'>) {
  return [topic.code, topic.name].filter(Boolean).join(' ') || 'Topic';
}

export function resourceSearchItem(
  entity: TutorSearchEntity,
  topics: ReadonlyMap<string, TutorSearchPathTopic> = new Map(),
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
    const subject = entity.data;
    return {
      scope: 'subjects', id: entity.id, title: getResourceSubjectNavLabel(subject), kind: 'subject',
      parents: ['Subjects'], color: subject.color, detail: subject.curriculum ?? undefined,
      destination: { href: subjectHref(subject.id) },
    };
  }

  const { subject } = entity.data;
  const parents = [searchScopes[entity.type === 'file' ? 'files' : entity.type === 'topic' ? 'topics' : 'flashcards'], getResourceSubjectNavLabel(subject), ...getTutorSearchTopicPath(entity, topics).map(topicLabel)];
  if (entity.type === 'topic') {
    return {
      scope: 'topics', id: entity.id, title: topicLabel(entity.data), kind: 'topic', parents, color: subject.color,
      destination: { href: { pathname: '/resource-topic/[topicId]', params: { topicId: entity.id, subjectId: subject.id } } },
    };
  }
  if (entity.type === 'file') {
    const { code, filename, type } = entity.data;
    return {
      scope: 'files', id: entity.id, title: `${code} ${formatResourceTypeLabel(type)}`, kind: 'file',
      parents, color: subject.color, detail: filename ?? undefined,
      destination: { href: { pathname: '/resource-file/[fileId]', params: { fileId: entity.id } } },
    };
  }

  const slug = getResourceSubjectSlug(subject);
  const { topic } = entity.data;
  if (!slug || !topic.code) return null;
  return {
    scope: 'flashcards', id: entity.id, title: 'Flashcards', kind: 'flashcards', parents, color: subject.color,
    destination: { webPath: `/resources/${encodeURIComponent(slug)}/${encodeURIComponent(topic.code)}/flashcards` },
  };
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
