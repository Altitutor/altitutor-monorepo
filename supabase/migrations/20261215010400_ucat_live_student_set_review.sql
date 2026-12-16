CREATE VIEW public.vstudent_ucat_live_set_reviews
WITH (security_barrier = true)
AS
SELECT attempt.id, attempt.attempted_at, attempt.completed_at, attempt.question_set_id,
  attempt.score_points, attempt.total_points, attempt.scaled_score, attempt.time_taken_seconds,
  attempt.set_time_limit_seconds, attempt.set_time_limit_at_exam_speed_seconds,
  attempt.effective_pace_multiplier, attempt.timing_source, attempt.student_set_speed,
  attempt.student_exam_speed, attempt.content_snapshot
FROM public.student_question_set_attempts attempt
JOIN public.students student ON student.id = attempt.student_id
WHERE student.user_id = (SELECT auth.uid())
  AND attempt.live_session_id IS NOT NULL AND attempt.completed_at IS NOT NULL
  AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL;

CREATE VIEW public.vstudent_ucat_live_set_question_reviews
WITH (security_barrier = true)
AS
SELECT answer.student_question_set_attempt_id, answer.question_id, answer.score,
  answer.time_spent_seconds,
  coalesce(question.time_burden_seconds, (answer.content_snapshot #>> '{question,timeBurdenSeconds}')::integer) AS time_burden_seconds,
  coalesce(question.response_type, (answer.content_snapshot #>> '{question,responseType}')::public.ucat_response_type) AS response_type,
  coalesce(question.answer_scheme, (answer.content_snapshot #>> '{question,answerScheme}')::public.ucat_answer_scheme) AS answer_scheme,
  coalesce(category.name, answer.content_snapshot #>> '{stem,categoryName}') AS category_name,
  coalesce(stem.question_stem_category_id, (answer.content_snapshot #>> '{stem,categoryId}')::uuid) AS question_stem_category_id,
  answer.answer_snapshot, answer.is_flagged, answer.attempted_at, answer.content_snapshot, answer.is_submitted
FROM public.student_question_attempts answer
JOIN public.student_question_set_attempts attempt ON attempt.id = answer.student_question_set_attempt_id AND attempt.student_id = answer.student_id
JOIN public.students student ON student.id = attempt.student_id
LEFT JOIN public.ucat_questions question ON question.id = answer.question_id
LEFT JOIN public.question_stems stem ON stem.id = question.question_stem_id
LEFT JOIN public.question_stem_categories category ON category.id = stem.question_stem_category_id
WHERE student.user_id = (SELECT auth.uid()) AND answer.is_submitted
  AND attempt.live_session_id IS NOT NULL AND attempt.completed_at IS NOT NULL
  AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL;

REVOKE ALL ON public.vstudent_ucat_live_set_reviews, public.vstudent_ucat_live_set_question_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vstudent_ucat_live_set_reviews, public.vstudent_ucat_live_set_question_reviews TO authenticated, service_role;
