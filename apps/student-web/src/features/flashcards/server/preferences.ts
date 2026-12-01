import { type NextRequest, NextResponse } from 'next/server';

import { getServerSupabaseAdmin } from '@/shared/lib/supabase/server';

import { authenticatedFlashcardClient } from './user-client';

async function student(request: NextRequest) {
  const user = await authenticatedFlashcardClient(request);
  if (!user) return null;
  const { data } = await user.rpc('current_student_id');
  return data;
}

function validTimezone(value: string) {
  try {
    new Intl.DateTimeFormat('en-AU', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

function validAllowance(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 9999;
}

export async function GET(request: NextRequest) {
  const studentId = await student(request);
  if (!studentId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const admin = getServerSupabaseAdmin();
  let { data } = await admin.from('student_flashcard_preferences').select('*').eq('student_id', studentId).maybeSingle();
  if (data?.pending_timezone && data.pending_timezone_effective_at && new Date(data.pending_timezone_effective_at) <= new Date()) {
    const updated = await admin.from('student_flashcard_preferences').update({
      timezone: data.pending_timezone,
      pending_timezone: null,
      pending_timezone_effective_at: null,
      timezone_confirmed_at: new Date().toISOString(),
    }).eq('student_id', studentId).select('*').single();
    data = updated.data;
  }
  return NextResponse.json({ data: data ?? {
    student_id: studentId,
    new_cards_per_study_day: 20,
    review_cards_per_study_day: 200,
    timezone: 'Australia/Adelaide',
    timezone_confirmed_at: null,
    pending_timezone: null,
    pending_timezone_effective_at: null,
  } });
}

export async function PUT(request: NextRequest) {
  const studentId = await student(request);
  if (!studentId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { newLimit, reviewLimit, timezone } = await request.json() as { newLimit?: unknown; reviewLimit?: unknown; timezone?: unknown };
  if (!validAllowance(newLimit) || !validAllowance(reviewLimit) || typeof timezone !== 'string' || !validTimezone(timezone)) {
    return NextResponse.json({ error: 'Invalid preferences' }, { status: 400 });
  }

  const admin = getServerSupabaseAdmin();
  const now = new Date().toISOString();
  const { data: existing } = await admin.from('student_flashcard_preferences').select('*').eq('student_id', studentId).maybeSingle();
  const currentTimezone = existing?.timezone ?? 'Australia/Adelaide';
  const timezoneChanged = currentTimezone !== timezone;
  const { data: bounds } = await admin.rpc('flashcard_study_day_bounds', { p_now: now, p_timezone: currentTimezone });
  const { data, error } = await admin.from('student_flashcard_preferences').upsert({
    student_id: studentId,
    new_cards_per_study_day: newLimit,
    review_cards_per_study_day: reviewLimit,
    timezone: currentTimezone,
    timezone_confirmed_at: now,
    pending_timezone: timezoneChanged ? timezone : existing?.pending_timezone ?? null,
    pending_timezone_effective_at: timezoneChanged ? bounds?.[0]?.ends_at ?? now : existing?.pending_timezone_effective_at ?? null,
    updated_at: now,
  }).select('*').single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ data });
}
