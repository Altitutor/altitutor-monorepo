import { NextRequest, NextResponse } from 'next/server'
import { captureApiError } from '@/lib/sentry/capture-api-error'
import { requireUcatTutor } from '@/features/ucat/shared/server/guard'
import { supabaseAdmin } from '@/shared/lib/supabase/server/admin'
import { buildSetAttemptDetail, type RawSetAttempt } from '@/features/ucat/students/progress/lib/set-attempt-detail'
export type { SetAttemptDetailResponse, SetAttemptQuestion } from '@/features/ucat/students/progress/lib/set-attempt-detail'

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ studentId: string; attemptId: string }> },
) {
  const access = await requireUcatTutor()
  if (!access.ok) return access.response

  const { studentId, attemptId } = await params
  if (!studentId || !attemptId) {
    return NextResponse.json(
      { error: 'Missing studentId or attemptId' },
      { status: 400 },
    )
  }

  const { data: authorizedAttempt, error: authorizationError } =
    await access.userClient
      .from('vtutor_ucat_student_set_attempt_detail')
      .select('attempt_id')
      .eq('attempt_id', attemptId)
      .eq('student_id', studentId)
      .maybeSingle()

  if (authorizationError) {
    captureApiError(
      authorizationError,
      '/api/ucat/students/[studentId]/progress/sets/[attemptId]',
    )
    return NextResponse.json(
      { error: authorizationError.message },
      { status: 500 },
    )
  }
  if (!authorizedAttempt) {
    return NextResponse.json(
      { error: 'Set attempt not found' },
      { status: 404 },
    )
  }
  if (!supabaseAdmin) {
    return NextResponse.json(
      { error: 'Attempt review is not configured on this server' },
      { status: 500 },
    )
  }

  const { data: attempt, error: attemptError } = await supabaseAdmin
    .from('student_question_set_attempts')
    .select(
      'id, attempted_at, completed_at, question_set_id, score_points, total_points, scaled_score, time_taken_seconds, set_time_limit_seconds, set_time_limit_at_exam_speed_seconds, effective_pace_multiplier, student_set_speed, student_exam_speed, content_snapshot, live_session_id',
    )
    .eq('id', attemptId)
    .eq('student_id', studentId)
    .maybeSingle()

  if (attemptError) {
    captureApiError(
      attemptError,
      '/api/ucat/students/[studentId]/progress/sets/[attemptId]',
    )
    return NextResponse.json({ error: attemptError.message }, { status: 500 })
  }
  if (!attempt) {
    return NextResponse.json(
      { error: 'Set attempt not found' },
      { status: 404 },
    )
  }

  const { data: rows, error: questionError } = await supabaseAdmin
    .from('student_question_attempts')
    .select(
      'question_id, score, time_spent_seconds, answer_snapshot, is_flagged, attempted_at, content_snapshot',
    )
    .eq('student_question_set_attempt_id', attemptId)
    .eq('student_id', studentId)
    .eq('is_submitted', true)

  if (questionError) {
    captureApiError(
      questionError,
      '/api/ucat/students/[studentId]/progress/sets/[attemptId]',
    )
    return NextResponse.json({ error: questionError.message }, { status: 500 })
  }

  return NextResponse.json(buildSetAttemptDetail(attempt as unknown as RawSetAttempt, rows ?? []))
}
