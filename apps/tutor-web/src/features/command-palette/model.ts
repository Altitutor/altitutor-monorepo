import {
  getResourceSubjectHref,
  getResourceSubjectNavLabel,
  type TutorSearchEntity,
} from '@altitutor/shared';
import { getTutorResourceSubjectHref } from '@/features/resources/lib/helpers';
import type { PaletteTopic, ResourceScope, TutorCommandPaletteEntityResult } from './types';

export const resourceCategories = [
  { type: 'category', label: 'Subjects' },
  { type: 'category', label: 'Files' },
] as const;

export type ResourceCategory = (typeof resourceCategories)[number];
export type PaletteFrame = ResourceCategory | ResourceScope;

export function topicLabel(topic: Omit<PaletteTopic, 'id'>): string {
  return [topic.code, topic.name].filter(Boolean).join(' ') || 'Topic';
}

export function frameLabel(frame: PaletteFrame): string {
  if (frame.type === 'category') return frame.label;
  if (frame.type === 'topic') return topicLabel(frame.topic);
  return getResourceSubjectNavLabel(frame.subject);
}

export function resourceScopeHref(scope: ResourceScope): string {
  if (scope.type === 'subject') return getTutorResourceSubjectHref(scope.subject);
  return `${getResourceSubjectHref(scope.subject)}/${encodeURIComponent(scope.topic.code ?? '')}`;
}

export function getEntityScope(entity: TutorSearchEntity): ResourceScope | null {
  if (entity.type === 'subject') return { type: 'subject', subject: entity.data };
  if (entity.type === 'topic') {
    return {
      type: 'topic',
      subject: entity.data.subject,
      topic: { id: entity.id, code: entity.data.code, name: entity.data.name },
    };
  }
  return null;
}

export function toPaletteResult(
  entity: TutorSearchEntity,
  parents: ResourceScope[],
): TutorCommandPaletteEntityResult {
  const scope = getEntityScope(entity);
  if (scope) return { ...entity, href: resourceScopeHref(scope), parents };
  if (entity.type === 'file' || entity.type === 'flashcards') {
    const topicHref = resourceScopeHref({
      type: 'topic',
      subject: entity.data.subject,
      topic: entity.data.topic,
    });
    const suffix = entity.type === 'file' ? encodeURIComponent(entity.data.code.toLowerCase()) : 'flashcards';
    return { ...entity, href: `${topicHref}/${suffix}`, parents };
  }
  return { ...entity, href: '/classes', parents };
}
