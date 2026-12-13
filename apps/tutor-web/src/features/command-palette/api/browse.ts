import {
  buildCodeAndFilenameOrFilter,
  buildSubjectNameOrFilter,
  type TutorSearchEntity,
} from '@altitutor/shared';
import type { TutorTopicRow } from '@/features/resources/lib/types';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { topicLabel, toPaletteResult, type PaletteFrame } from '../model';
import type { ResourceScope, TutorCommandPaletteEntityResult } from '../types';

const PAGE_SIZE = 30;

interface BrowsePage {
  results: TutorCommandPaletteEntityResult[];
  nextOffset?: number;
}

export async function browsePaletteResources(
  current: PaletteFrame,
  search: string,
  offset: number,
  subjectTopics: Promise<TutorTopicRow[]> | null,
): Promise<BrowsePage> {
  const supabase = getSupabaseClient();
  const end = offset + PAGE_SIZE;

  if (current.type === 'category') {
    let request = supabase
      .from('vtutor_subjects')
      .select('*')
      .order('curriculum')
      .order('year_level')
      .order('name')
      .order('id')
      .range(offset, end);
    if (search) request = request.or(buildSubjectNameOrFilter(search));
    const { data, error } = await request;
    if (error) throw error;

    return {
      results: (data ?? []).slice(0, PAGE_SIZE).flatMap((row) => {
        const { id } = row;
        return id ? [toPaletteResult({ type: 'subject', id, data: { ...row, id } }, [])] : [];
      }),
      nextOffset: (data?.length ?? 0) > PAGE_SIZE ? end : undefined,
    };
  }

  const { subject } = current;
  const files = current.type === 'topic' ? getTopicFiles(current, search, offset, end) : null;

  if (subjectTopics) {
    const [topics, filePage] = await Promise.all([subjectTopics, files]);
    const matches = searchTopicsInScope(topics, current, search);
    return {
      results: [...matches.slice(offset, end), ...(filePage?.results ?? [])],
      nextOffset: matches.length > end || filePage?.hasMore ? end : undefined,
    };
  }

  let children = supabase
    .from('vtutor_topics')
    .select('*')
    .eq('subject_id', subject.id)
    .not('code', 'is', null)
    .order('index')
    .order('id')
    .range(offset, end);
  children = current.type === 'topic'
    ? children.eq('parent_id', current.topic.id)
    : children.is('parent_id', null);
  const [topicsResponse, filesResponse] = await Promise.all([children, files]);
  if (topicsResponse.error) throw topicsResponse.error;

  const topics = topicsResponse.data ?? [];
  const results = topics.slice(0, PAGE_SIZE).flatMap((row) => {
    const { id } = row;
    return id ? [toPaletteResult({ type: 'topic', id, data: { ...row, id, subject } }, [])] : [];
  });

  return {
    results: [...results, ...(filesResponse?.results ?? [])],
    nextOffset: topics.length > PAGE_SIZE || filesResponse?.hasMore ? end : undefined,
  };
}

async function getTopicFiles(
  { subject, topic }: Extract<ResourceScope, { type: 'topic' }>,
  search: string,
  offset: number,
  end: number,
) {
  let request = getSupabaseClient()
    .from('vtutor_topics_files')
    .select('id, code, type, filename')
    .eq('topic_id', topic.id)
    .not('code', 'is', null)
    .order('type')
    .order('index')
    .order('id')
    .range(offset, end);
  if (search) request = request.or(buildCodeAndFilenameOrFilter('code', 'filename', search));
  const { data, error } = await request;
  if (error) throw error;

  const entities = (data ?? []).slice(0, PAGE_SIZE).flatMap((row): TutorSearchEntity[] => {
    const { id, code, type, filename } = row;
    return id && code ? [{
      type: 'file',
      id,
      data: { id, code, filename, type: type ?? 'other', topic_id: topic.id, topic, subject },
    }] : [];
  });
  return { results: entities.map((entity) => toPaletteResult(entity, [])), hasMore: (data?.length ?? 0) > PAGE_SIZE };
}

export async function getSubjectTopics(subjectId: string): Promise<TutorTopicRow[]> {
  const supabase = getSupabaseClient();
  const batchSize = 500;
  const topics: TutorTopicRow[] = [];
  while (true) {
    const { data, error } = await supabase
      .from('vtutor_topics')
      .select('*')
      .eq('subject_id', subjectId)
      .order('id')
      .range(topics.length, topics.length + batchSize - 1);
    if (error) throw error;
    topics.push(...data);
    if (data.length < batchSize) return topics;
  }
}

function searchTopicsInScope(
  topics: TutorTopicRow[],
  current: ResourceScope,
  search: string,
): TutorCommandPaletteEntityResult[] {
  const { subject } = current;
  const scopeId = current.type === 'topic' ? current.topic.id : null;
  const tokens = search.toLowerCase().split(/\s+/);
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  const results: TutorCommandPaletteEntityResult[] = [];

  for (const topic of topics) {
    if (!topic.id || !topic.code || topic.id === scopeId) continue;
    const title = topicLabel(topic).toLowerCase();
    if (!tokens.every((token) => title.includes(token))) continue;

    const parents: ResourceScope[] = [];
    const seen = new Set([topic.id]);
    let parentId = topic.parent_id;
    while (parentId && parentId !== scopeId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = byId.get(parentId);
      if (!parent?.code) break;
      parents.push({ type: 'topic', subject, topic: { id: parentId, code: parent.code, name: parent.name } });
      parentId = parent.parent_id;
    }
    if (parentId !== scopeId) continue;

    results.push(toPaletteResult({ type: 'topic', id: topic.id, data: { ...topic, id: topic.id, subject } }, parents.reverse()));
  }
  return results.sort((a, b) => a.type === 'topic' && b.type === 'topic'
    ? (a.data.code ?? '').localeCompare(b.data.code ?? '', undefined, { numeric: true })
    : 0);
}
