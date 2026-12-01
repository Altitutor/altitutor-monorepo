import { buildCodeAndFilenameOrFilter, buildSubjectNameOrFilter, getResourceSubjectSlug, type TutorSubjectSummary } from '@altitutor/shared';

import { supabase } from '@/lib/supabase';

import type { BrowseTopic } from './search-model';

const pageSize = 30;
const subjectColumns = 'id, short_name, long_name, name, color, curriculum';

export async function browseSubjects(search: string, offset: number, signal: AbortSignal) {
  let request = supabase.from('vtutor_subjects').select(subjectColumns)
    .order('curriculum').order('year_level').order('name').order('id').range(offset, offset + pageSize);
  if (search) request = request.or(buildSubjectNameOrFilter(search));
  const { data, error } = await request.abortSignal(signal);
  if (error) throw new Error(error.message);
  return {
    rows: data.slice(0, pageSize).filter((row): row is TutorSubjectSummary => Boolean(row.id) && getResourceSubjectSlug(row) !== 'ucat'),
    nextOffset: data.length > pageSize ? offset + pageSize : undefined,
  };
}

export async function browseSubject(subjectId: string, signal: AbortSignal): Promise<TutorSubjectSummary | null> {
  const { data, error } = await supabase.from('vtutor_subjects').select(subjectColumns)
    .eq('id', subjectId).abortSignal(signal).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.id ? { ...data, id: data.id } : null;
}

export async function browseSubjectTopics(subjectId: string, signal: AbortSignal): Promise<BrowseTopic[]> {
  const batchSize = 200;
  const topics: BrowseTopic[] = [];
  for (let offset = 0; ; offset += batchSize) {
    const { data, error } = await supabase.from('vtutor_topics').select('id, subject_id, parent_id, code, name, index')
      .eq('subject_id', subjectId).order('id').range(offset, offset + batchSize - 1).abortSignal(signal);
    if (error) throw new Error(error.message);
    topics.push(...data.flatMap((row) => row.id ? [{ ...row, id: row.id }] : []));
    if (data.length < batchSize) return topics;
  }
}

export async function browseTopicFiles(topicId: string, search: string, offset: number, signal: AbortSignal) {
  let request = supabase.from('vtutor_topics_files').select('id, code, filename, type')
    .eq('topic_id', topicId).not('code', 'is', null).order('type').order('index').order('id').range(offset, offset + pageSize);
  if (search) request = request.or(buildCodeAndFilenameOrFilter('code', 'filename', search));
  const { data, error } = await request.abortSignal(signal);
  if (error) throw new Error(error.message);
  return {
    rows: data.slice(0, pageSize).flatMap((row) => row.id && row.code
      ? [{ id: row.id, code: row.code, filename: row.filename, type: row.type ?? 'other' }]
      : []),
    nextOffset: data.length > pageSize ? offset + pageSize : undefined,
  };
}
