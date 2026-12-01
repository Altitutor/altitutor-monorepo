import {
  getTutorSearchPathTopics,
  getTutorSearchTopicPath,
  searchTutorEntities,
} from '@altitutor/shared';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { toPaletteResult } from '../model';
import type { ResourceScope, TutorCommandPaletteEntityResult } from '../types';

export async function searchCommandPaletteEntities(
  search: string,
  types?: readonly string[],
): Promise<TutorCommandPaletteEntityResult[]> {
  const supabase = getSupabaseClient();
  const entities = await searchTutorEntities(supabase, search, types);
  const topics = await getTutorSearchPathTopics(supabase, entities);

  return entities.map((entity) => {
    if (entity.type === 'class' || entity.type === 'subject') return toPaletteResult(entity, []);
    const { subject } = entity.data;
    const parents: ResourceScope[] = [
      { type: 'subject', subject },
      ...getTutorSearchTopicPath(entity, topics).map((topic) => ({ type: 'topic' as const, subject, topic })),
    ];
    return toPaletteResult(entity, parents);
  });
}
