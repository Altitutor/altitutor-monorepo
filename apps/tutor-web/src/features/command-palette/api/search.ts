import { searchTutorEntities, type TutorSearchEntity } from '@altitutor/shared';
import type { TutorTopicRow } from '@/features/resources/lib/types';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { toPaletteResult } from '../model';
import type { ResourceScope, TutorCommandPaletteEntityResult } from '../types';

type PathTopic = Pick<TutorTopicRow, 'id' | 'subject_id' | 'parent_id' | 'code' | 'name'>;

function getParents(
  entity: TutorSearchEntity,
  topics: Map<string, PathTopic>,
): ResourceScope[] {
  if (entity.type === 'class' || entity.type === 'subject') return [];
  const { subject } = entity.data;
  const parents: ResourceScope[] = [];
  const visited = new Set<string>();
  let id = entity.type === 'topic' ? entity.data.parent_id : entity.data.topic.id;
  if (entity.type === 'topic') visited.add(entity.id);

  while (id && !visited.has(id)) {
    visited.add(id);
    const topic = topics.get(id);
    if (topic?.subject_id !== subject.id || !topic.code) break;
    parents.push({ type: 'topic', subject, topic: { id, code: topic.code, name: topic.name } });
    id = topic.parent_id;
  }

  // Retain the immediate parent already supplied by file and flashcard search
  // if it disappears between the search and the path lookup.
  if (parents.length === 0 && entity.type !== 'topic') {
    parents.push({ type: 'topic', subject, topic: entity.data.topic });
  }
  parents.push({ type: 'subject', subject });
  return parents.reverse();
}

export async function searchCommandPaletteEntities(
  search: string,
  types?: readonly string[],
): Promise<TutorCommandPaletteEntityResult[]> {
  const supabase = getSupabaseClient();
  const entities = await searchTutorEntities(supabase, search, types);
  const topics = new Map<string, PathTopic>();
  const requested = new Set<string>();
  let ids = entities.flatMap((entity) => {
    if (entity.type === 'topic') {
      topics.set(entity.id, entity.data);
      return entity.data.parent_id ? [entity.data.parent_id] : [];
    }
    return entity.type === 'file' || entity.type === 'flashcards' ? [entity.data.topic.id] : [];
  });

  while (ids.length > 0) {
    const missingIds = [...new Set(ids)].filter((id) => !topics.has(id) && !requested.has(id));
    if (missingIds.length === 0) break;
    for (const id of missingIds) requested.add(id);
    const { data, error } = await supabase
      .from('vtutor_topics')
      .select('id, subject_id, parent_id, code, name')
      .in('id', missingIds);
    if (error) throw error;

    ids = [];
    for (const topic of data ?? []) {
      if (topic.id) topics.set(topic.id, topic);
      if (topic.parent_id) ids.push(topic.parent_id);
    }
  }

  return entities.map((entity) => toPaletteResult(entity, getParents(entity, topics)));
}
