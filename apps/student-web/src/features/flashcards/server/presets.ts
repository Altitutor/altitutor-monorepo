import { DEFAULT_FLASHCARD_STUDY_PRESET_ID } from '@altitutor/shared';
import { type NextRequest, NextResponse } from 'next/server';

import { getServerSupabaseAdmin } from '@/shared/lib/supabase/server';

import { authenticatedFlashcardClient } from './user-client';

async function context(request: NextRequest) {
  const user = await authenticatedFlashcardClient(request);
  if (!user) return null;
  const [{ data: studentId }, { data: access }] = await Promise.all([
    user.rpc('current_student_id'),
    user.from('vstudent_online_subject_access').select('subject_id'),
  ]);
  return studentId ? {
    studentId,
    subjectIds: [...new Set((access ?? []).map((row) => row.subject_id).filter((id): id is string => Boolean(id)))],
  } : null;
}

export async function GET(request: NextRequest) {
  const ctx = await context(request);
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const admin = getServerSupabaseAdmin();
  const { data: assigned } = ctx.subjectIds.length
    ? await admin.from('subject_flashcard_study_presets').select('preset_id').in('subject_id', ctx.subjectIds)
    : { data: [] };
  const ids = [...new Set([DEFAULT_FLASHCARD_STUDY_PRESET_ID, ...(assigned ?? []).map((assignment) => assignment.preset_id)])];
  const [{ data: presets }, { data: versions }, { data: personal }] = await Promise.all([
    admin.from('flashcard_study_presets').select('id,name').in('id', ids),
    admin.from('flashcard_study_preset_versions').select('preset_id,version,desired_retention').in('preset_id', ids).order('version', { ascending: false }),
    admin.from('student_flashcard_preset_preferences').select('preset_id,desired_retention,optimized_at').eq('student_id', ctx.studentId).in('preset_id', ids),
  ]);
  const data = (presets ?? []).map((preset) => ({
    id: preset.id,
    name: preset.name,
    defaultRetention: Number(versions?.find((version) => version.preset_id === preset.id)?.desired_retention ?? 0.9),
    desiredRetention: personal?.find((preference) => preference.preset_id === preset.id)?.desired_retention ?? null,
    optimizedAt: personal?.find((preference) => preference.preset_id === preset.id)?.optimized_at ?? null,
  }));
  return NextResponse.json({ data });
}

export async function PUT(request: NextRequest) {
  const ctx = await context(request);
  if (!ctx) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { presetId, desiredRetention } = await request.json() as { presetId?: unknown; desiredRetention?: unknown };
  if (typeof presetId !== 'string' || typeof desiredRetention !== 'number' || desiredRetention < 0.8 || desiredRetention > 0.95) {
    return NextResponse.json({ error: 'Invalid retention' }, { status: 400 });
  }
  const { error } = await getServerSupabaseAdmin().from('student_flashcard_preset_preferences').upsert({
    student_id: ctx.studentId,
    preset_id: presetId,
    desired_retention: desiredRetention,
  });
  return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ data: true });
}
