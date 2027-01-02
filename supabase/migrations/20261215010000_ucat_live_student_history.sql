CREATE VIEW public.vstudent_ucat_live_practice_reviews
WITH (security_barrier = true)
AS
SELECT practice.id, practice.ucat_section_id, section.name AS section_name,
  practice.section_key, practice.score_points, practice.total_points,
  practice.question_count, practice.started_at, practice.completed_at, practice.stems_snapshot
FROM public.student_practice_sessions practice
JOIN public.students student ON student.id = practice.student_id
JOIN public.ucat_sections section ON section.id = practice.ucat_section_id
WHERE student.user_id = (SELECT auth.uid())
  AND practice.live_session_id IS NOT NULL
  AND practice.completed_at IS NOT NULL
  AND practice.discarded_at IS NULL
  AND practice.expired_at IS NULL;

CREATE VIEW public.vstudent_ucat_live_practice_question_reviews
WITH (security_barrier = true)
AS
SELECT attempt.student_practice_session_id, attempt.question_id, attempt.score,
  attempt.time_spent_seconds,
  coalesce(question.time_burden_seconds, (attempt.content_snapshot #>> '{question,timeBurdenSeconds}')::integer) AS time_burden_seconds,
  coalesce(question.response_type, (attempt.content_snapshot #>> '{question,responseType}')::public.ucat_response_type) AS response_type,
  coalesce(question.answer_scheme, (attempt.content_snapshot #>> '{question,answerScheme}')::public.ucat_answer_scheme) AS answer_scheme,
  coalesce(category.name, attempt.content_snapshot #>> '{stem,categoryName}') AS category_name,
  coalesce(stem.question_stem_category_id, (attempt.content_snapshot #>> '{stem,categoryId}')::uuid) AS question_stem_category_id,
  attempt.answer_snapshot, attempt.is_flagged, attempt.is_submitted
FROM public.student_question_attempts attempt
JOIN public.student_practice_sessions practice ON practice.id = attempt.student_practice_session_id
JOIN public.students student ON student.id = practice.student_id AND student.id = attempt.student_id
LEFT JOIN public.ucat_questions question ON question.id = attempt.question_id
LEFT JOIN public.question_stems stem ON stem.id = question.question_stem_id
LEFT JOIN public.question_stem_categories category ON category.id = stem.question_stem_category_id
WHERE student.user_id = (SELECT auth.uid())
  AND practice.live_session_id IS NOT NULL
  AND practice.completed_at IS NOT NULL
  AND practice.discarded_at IS NULL
  AND practice.expired_at IS NULL
  AND attempt.is_submitted;

CREATE VIEW public.vstudent_ucat_progress_attempt_history_live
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
  AND practice.discarded_at IS NULL AND practice.expired_at IS NULL;

CREATE VIEW public.vstudent_ucat_live_completed_sections
WITH (security_barrier = true)
AS
SELECT DISTINCT section.id, section.section_number
FROM public.ucat_sections section
JOIN public.vstudent_ucat_progress_attempt_history_live history ON history.section_id = section.id
JOIN public.vstudent_ucat_live_completed_attempts live ON live.id = history.id;

REVOKE ALL ON public.vstudent_ucat_live_practice_reviews, public.vstudent_ucat_live_practice_question_reviews,
  public.vstudent_ucat_progress_attempt_history_live, public.vstudent_ucat_live_completed_sections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vstudent_ucat_live_practice_reviews, public.vstudent_ucat_live_practice_question_reviews,
  public.vstudent_ucat_progress_attempt_history_live, public.vstudent_ucat_live_completed_sections TO authenticated, service_role;
