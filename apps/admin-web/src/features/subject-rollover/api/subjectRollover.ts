import { getSupabaseClient } from '@/shared/lib/supabase/client';
import { z } from 'zod';

const previewSchema = z.array(z.object({
  studentId: z.uuid(),
  studentName: z.string(),
  yearLevel: z.number().nullable(),
  sourceSubjectId: z.uuid().nullable(),
  sourceSubjectName: z.string().nullable(),
  nextSubjects: z.array(z.object({ id: z.uuid(), name: z.string() })),
  appliedSubjectId: z.uuid().nullable(),
  appliedSubjectName: z.string().nullable(),
}));

export type SubjectRolloverRow = z.infer<typeof previewSchema>[number];

export type SubjectRolloverChoice = {
  student_id: string;
  source_subject_id: string;
  next_subject_id: string;
  reviewed_subject_ids: string[];
};

export async function previewSubjectRollover(sourceYear: number) {
  const { data, error } = await getSupabaseClient().rpc('preview_subject_rollover', { p_source_year: sourceYear });
  if (error) throw new Error(error.message);
  return previewSchema.parse(data);
}

export async function applySubjectRollover(sourceYear: number, choices: SubjectRolloverChoice[]) {
  const { data, error } = await getSupabaseClient().rpc('apply_subject_rollover', {
    p_source_year: sourceYear,
    p_choices: choices,
  });
  if (error) throw new Error(error.message);
  return data;
}
