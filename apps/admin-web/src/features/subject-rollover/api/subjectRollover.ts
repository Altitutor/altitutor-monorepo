import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { z } from 'zod';

// PostgreSQL UUIDs include older IDs without an RFC version or variant.
const previewSchema = z.array(z.object({
  studentId: z.guid(),
  studentName: z.string(),
  yearLevel: z.number().nullable(),
  sourceSubjectId: z.guid().nullable(),
  sourceSubjectName: z.string().nullable(),
  nextSubjects: z.array(z.object({ id: z.guid(), name: z.string() })),
  appliedSubjects: z.array(z.object({ id: z.guid(), name: z.string().nullable() })),
}));

export type SubjectRolloverRow = z.infer<typeof previewSchema>[number];

export type RolloverSubject = SubjectRolloverRow['nextSubjects'][number];

export type SubjectRolloverChoice = {
  student_id: string;
  source_subject_id: string;
  next_subject_id: string;
  reviewed_subject_ids: string[];
};

export async function previewSubjectRollover(sourceYear: number) {
  const { data, error } = await getSupabaseClient().rpc('preview_subject_rollover', { p_source_year: sourceYear });
  if (error) throw new Error(error.message);
  const preview = previewSchema.safeParse(data);
  if (!preview.success) throw new Error('The rollover preview returned unexpected data.');
  return preview.data;
}

export async function applySubjectRollover(sourceYear: number, choices: SubjectRolloverChoice[]) {
  const { data, error } = await getSupabaseClient().rpc('apply_subject_rollover', {
    p_source_year: sourceYear,
    p_choices: choices,
  });
  if (error) throw new Error(error.message);
  return data;
}
