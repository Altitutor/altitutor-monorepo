import { buildFileCountByTopic, mapTopicFile, normalizeSlug } from '@altitutor/shared';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import type {
  ResourceAccessSource,
  ResourceFile,
  ResourceSubject,
  ResourceSubjectNavItem,
  StudentSubjectAccessRow,
  StudentSubjectRow,
  StudentTopicFileRow,
  StudentTopicRow,
} from '../lib/types';

type SubjectImageRow = {
  subject_id: string;
  filename: string | null;
  storage_path: string | null;
  bucket: string | null;
  mimetype: string | null;
};

type FlashcardTopicCountRow = {
  topic_id: string | null;
  flashcard_count: number | null;
  review_card_count: number | null;
};

export const RESOURCE_SIGNED_URL_LIFETIME_SECONDS = 60 * 60;

function castAccessSource(value: string | null): ResourceAccessSource | null {
  if (value === 'class_enrollment' || value === 'subscription' || value === 'manual') return value;
  return null;
}

export const resourcesApi = {
  async getAccessBySubjectId(): Promise<Map<string, ResourceAccessSource[]>> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.from('vstudent_online_subject_access').select('*');
    if (error) throw error;

    const rows = (data ?? []) as StudentSubjectAccessRow[];
    const map = new Map<string, ResourceAccessSource[]>();

    for (const row of rows) {
      if (!row.subject_id) continue;
      const source = castAccessSource(row.access_source);
      if (!source) continue;
      const current = map.get(row.subject_id) ?? [];
      if (!current.includes(source)) current.push(source);
      map.set(row.subject_id, current);
    }

    return map;
  },

  async getMySubjectNavItems(): Promise<ResourceSubjectNavItem[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('vstudent_online_subjects')
      .select('id, name, short_name, long_name, curriculum, year_level')
      .order('curriculum', { ascending: true })
      .order('year_level', { ascending: true })
      .order('name', { ascending: true });

    if (error) throw error;
    return ((data ?? []) as ResourceSubjectNavItem[]).filter((subject) => Boolean(subject.id));
  },

  async getMySubjects(): Promise<ResourceSubject[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('vstudent_online_subjects')
      .select('*')
      .order('curriculum', { ascending: true })
      .order('year_level', { ascending: true })
      .order('name', { ascending: true });

    if (error) throw error;
    const subjects = ((data ?? []) as StudentSubjectRow[]).filter((s): s is StudentSubjectRow & { id: string } => Boolean(s.id));

    const subjectsClient = supabase as unknown as {
      from: (table: string) => {
        select: (columns: string) => {
          in: (column: string, values: string[]) => Promise<{ data: SubjectImageRow[] | null; error: Error | null }>;
        };
      };
    };

    let imageMap = new Map<string, ResourceSubject['image']>();
    if (subjects.length > 0) {
      const { data: imageRows, error: imageError } = await subjectsClient
        .from('vstudent_subject_images')
        .select('subject_id, filename, storage_path, bucket, mimetype')
        .in('subject_id', subjects.map((s) => s.id));

      if (!imageError && imageRows) {
        imageMap = new Map(
          imageRows.map((row) => [
            row.subject_id,
            {
              filename: row.filename,
              storage_path: row.storage_path,
              bucket: row.bucket,
              mimetype: row.mimetype,
            },
          ])
        );
      }
    }

    return subjects.map((subject) => ({ ...subject, image: imageMap.get(subject.id) ?? null }));
  },

  async getSubjectByShortName(subjectShortName: string): Promise<ResourceSubject | null> {
    const subjects = await resourcesApi.getMySubjectNavItems();
    const slug = normalizeSlug(subjectShortName);
    const subject =
      subjects.find((subject) => normalizeSlug(subject.short_name ?? '') === slug) ??
      subjects.find((subject) => normalizeSlug(subject.name ?? '') === slug) ??
      null;
    return subject as ResourceSubject | null;
  },

  async getTopicsBySubject(subjectId: string): Promise<StudentTopicRow[]> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('vstudent_topics')
      .select('*')
      .eq('subject_id', subjectId)
      .order('parent_id', { ascending: true })
      .order('index', { ascending: true });

    if (error) throw error;
    return (data ?? []) as StudentTopicRow[];
  },

  async getTopicByCode(subjectId: string, topicCode: string): Promise<StudentTopicRow | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('vstudent_topics')
      .select('*')
      .eq('subject_id', subjectId)
      .ilike('code', topicCode)
      .maybeSingle();

    if (error && error.code !== 'PGRST116') throw error;
    return (data as StudentTopicRow | null) ?? null;
  },

  async getFileCountsBySubject(subjectId: string): Promise<Map<string, number>> {
    const supabase = getSupabaseClient();
    const topics = await resourcesApi.getTopicsBySubject(subjectId);
    const topicIds = topics.map((t) => t.id).filter((id): id is string => Boolean(id));
    if (!topicIds.length) return new Map();

    const { data, error } = await supabase
      .from('vstudent_topics_files')
      .select('topic_id')
      .in('topic_id', topicIds);

    if (error) throw error;
    const counts = buildFileCountByTopic((data ?? []) as Pick<StudentTopicFileRow, 'topic_id'>[]);
    const { data: flashcardTopics, error: flashcardError } = await supabase
      .from('vstudent_flashcard_topics')
      .select('topic_id, flashcard_count, review_card_count')
      .in('topic_id', topicIds);

    if (flashcardError) throw flashcardError;
    for (const row of (flashcardTopics ?? []) as FlashcardTopicCountRow[]) {
      if (!row.topic_id) continue;
      if ((row.flashcard_count ?? 0) <= 0 && (row.review_card_count ?? 0) <= 0) continue;
      counts.set(row.topic_id, (counts.get(row.topic_id) ?? 0) + 1);
    }

    return counts;
  },

  async getTopicFiles(topicId: string, observation?: FileReadObservation): Promise<ResourceFile[]> {
    const supabase = getSupabaseClient();
    const query = supabase
      .from('vstudent_topics_files')
      .select('*')
      .eq('topic_id', topicId)
      .order('type', { ascending: true })
      .order('index', { ascending: true });
    if (observation) query.abortSignal(observation.signal);
    const { data, error, status } = await query;
    observation?.finish(status, error?.code);

    if (error) throw error;
    return ((data ?? []) as StudentTopicFileRow[])
      .map(mapTopicFile)
      .filter((row): row is ResourceFile => row !== null);
  },

  async getTopicFileByCode(topicId: string, fileCode: string, observation?: FileReadObservation): Promise<ResourceFile | null> {
    const supabase = getSupabaseClient();
    const query = supabase
      .from('vstudent_topics_files')
      .select('*')
      .eq('topic_id', topicId)
      .ilike('code', fileCode);
    if (observation) query.abortSignal(observation.signal);
    const { data, error, status } = await query.maybeSingle();
    observation?.finish(status, error?.code);

    if (error && error.code !== 'PGRST116') throw error;
    if (!data) return null;
    return mapTopicFile(data as StudentTopicFileRow);
  },

  async getSignedFileUrl(file: ResourceFile, expiresIn = RESOURCE_SIGNED_URL_LIFETIME_SECONDS): Promise<string | null> {
    if (file.externalUrl) {
      return null;
    }
    if (!file.bucket || !file.storagePath) {
      return null;
    }
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.storage.from(file.bucket).createSignedUrl(file.storagePath, expiresIn);
    if (error) throw error;
    return data.signedUrl;
  },
};

type FileReadObservation = { signal: AbortSignal; finish(status: number, code?: string): void };
