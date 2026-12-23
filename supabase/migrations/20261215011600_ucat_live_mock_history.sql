CREATE OR REPLACE VIEW public.vstudent_ucat_progress_attempt_history_live
WITH (security_barrier = true)
AS
SELECT * FROM public.vstudent_ucat_progress_attempt_history
UNION ALL
SELECT 'set'::text, attempt.id, placement.section_id, section.name,
  attempt.question_set_id, attempt.content_snapshot -> 'name', false,
  attempt.attempted_at, attempt.completed_at, attempt.score_points, attempt.total_points,
  attempt.scaled_score, attempt.time_taken_seconds, attempt.set_time_limit_seconds,
  attempt.student_set_speed, attempt.student_exam_speed, attempt.was_timed,
  NULL::integer, NULL::numeric, attempt.effective_pace_multiplier, attempt.timing_source
FROM public.student_question_set_attempts attempt
JOIN public.students student ON student.id = attempt.student_id
LEFT JOIN LATERAL (
  SELECT (question_attempt.content_snapshot #>> '{stem,sectionId}')::uuid AS section_id
  FROM public.student_question_attempts question_attempt
  WHERE question_attempt.student_question_set_attempt_id = attempt.id
  ORDER BY question_attempt.attempted_at, question_attempt.id LIMIT 1
) placement ON true
LEFT JOIN public.ucat_sections section ON section.id = placement.section_id
WHERE student.user_id = (SELECT auth.uid()) AND NOT (SELECT public.is_ucat_student())
  AND attempt.live_session_id IS NOT NULL AND attempt.completed_at IS NOT NULL
  AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL
  AND attempt.student_ucat_mock_attempt_id IS NULL
UNION ALL
SELECT 'practice'::text, practice.id, practice.ucat_section_id, section.name,
  practice.ucat_section_id, to_jsonb(section.name), practice.unlimited,
  practice.started_at, practice.completed_at, practice.score_points, practice.total_points,
  NULL::numeric, extract(epoch FROM (practice.completed_at - practice.started_at))::integer,
  NULL::integer, NULL::numeric, NULL::numeric, false, practice.question_count,
  NULL::numeric, CASE WHEN practice.was_timed AND jsonb_typeof(practice.filters_snapshot -> 'timeSpeedMultiplier') = 'number'
    THEN (practice.filters_snapshot ->> 'timeSpeedMultiplier')::numeric ELSE NULL::numeric END, NULL::text
FROM public.student_practice_sessions practice
JOIN public.students student ON student.id = practice.student_id
JOIN public.ucat_sections section ON section.id = practice.ucat_section_id
WHERE student.user_id = (SELECT auth.uid()) AND NOT (SELECT public.is_ucat_student())
  AND practice.live_session_id IS NOT NULL AND practice.completed_at IS NOT NULL
  AND practice.discarded_at IS NULL AND practice.expired_at IS NULL
UNION ALL
SELECT 'mock'::text, attempt.id, NULL::uuid, NULL::text, attempt.ucat_mock_id,
  attempt.content_snapshot->'name', false, attempt.attempted_at, attempt.completed_at,
  attempt.score_points, attempt.total_points, attempt.scaled_score, attempt.time_taken,
  attempt.mock_time_limit_seconds, NULL::numeric, attempt.student_mock_speed,
  (attempt.mock_time_limit_seconds IS NOT NULL AND attempt.mock_time_limit_seconds > 0),
  NULL::integer, 2700::numeric, CASE WHEN attempt.mock_time_limit_seconds > 0 THEN 1::numeric ELSE NULL::numeric END, 'mock_blueprint'::text
FROM public.student_ucat_mock_attempts attempt
JOIN public.students student ON student.id = attempt.student_id
WHERE student.user_id = (SELECT auth.uid()) AND NOT (SELECT public.is_ucat_student())
  AND attempt.live_session_id IS NOT NULL AND attempt.completed_at IS NOT NULL
  AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL;

CREATE OR REPLACE VIEW public.vstudent_ucat_live_completed_attempts WITH (security_barrier = true) AS
SELECT attempt.id, attempt.live_session_id FROM public.student_question_set_attempts attempt
JOIN public.students student ON student.id = attempt.student_id
WHERE student.user_id = (SELECT auth.uid()) AND attempt.completed_at IS NOT NULL AND attempt.live_session_id IS NOT NULL
UNION ALL
SELECT attempt.id, attempt.live_session_id FROM public.student_practice_sessions attempt
JOIN public.students student ON student.id = attempt.student_id
WHERE student.user_id = (SELECT auth.uid()) AND attempt.completed_at IS NOT NULL AND attempt.live_session_id IS NOT NULL
UNION ALL
SELECT attempt.id, attempt.live_session_id FROM public.student_ucat_mock_attempts attempt
JOIN public.students student ON student.id = attempt.student_id
WHERE student.user_id = (SELECT auth.uid()) AND attempt.completed_at IS NOT NULL AND attempt.live_session_id IS NOT NULL;
