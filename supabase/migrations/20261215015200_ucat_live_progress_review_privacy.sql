CREATE OR REPLACE VIEW public.vstudent_ucat_live_practice_reviews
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
  AND practice.expired_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.ucat_live_student_question_attempts embedded
    JOIN public.ucat_live_sessions live ON live.session_id = embedded.session_id
    WHERE embedded.id = practice.id AND embedded.module_block_id IS NOT NULL
      AND live.ended_at IS NULL
  )
  AND EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = practice.live_session_id AND live.ended_at IS NOT NULL);

CREATE OR REPLACE VIEW public.vstudent_ucat_live_practice_question_reviews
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
  AND attempt.is_submitted
  AND NOT EXISTS (
    SELECT 1 FROM public.ucat_live_student_question_attempts embedded
    JOIN public.ucat_live_sessions live ON live.session_id = embedded.session_id
    WHERE embedded.id = practice.id AND embedded.module_block_id IS NOT NULL
      AND live.ended_at IS NULL
  )
  AND EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = practice.live_session_id AND live.ended_at IS NOT NULL);

CREATE OR REPLACE VIEW public.vstudent_ucat_live_set_reviews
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
  AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL
  AND EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = attempt.live_session_id AND live.ended_at IS NOT NULL);

CREATE OR REPLACE VIEW public.vstudent_ucat_live_set_question_reviews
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
  AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL
  AND EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = attempt.live_session_id AND live.ended_at IS NOT NULL);

CREATE OR REPLACE VIEW public.vstudent_ucat_live_mock_reviews WITH (security_barrier = true) AS
SELECT attempt.id, attempt.ucat_mock_id, attempt.attempted_at, attempt.completed_at, attempt.score_points,
  attempt.total_points, attempt.scaled_score, attempt.time_taken, attempt.mock_time_limit_seconds,
  attempt.mock_time_limit_at_exam_speed_seconds, attempt.student_mock_speed, attempt.content_snapshot
FROM public.student_ucat_mock_attempts attempt
JOIN public.students student ON student.id = attempt.student_id
WHERE student.user_id = (SELECT auth.uid()) AND attempt.live_session_id IS NOT NULL AND attempt.completed_at IS NOT NULL
  AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL
  AND EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = attempt.live_session_id AND live.ended_at IS NOT NULL);

CREATE OR REPLACE VIEW public.vstudent_ucat_live_mock_set_reviews WITH (security_barrier = true) AS
SELECT child.id, child.question_set_id, child.student_ucat_mock_attempt_id, child.score_points, child.total_points,
  child.scaled_score, child.content_snapshot
FROM public.student_question_set_attempts child
JOIN public.student_ucat_mock_attempts parent ON parent.id = child.student_ucat_mock_attempt_id AND parent.student_id = child.student_id
JOIN public.students student ON student.id = parent.student_id
WHERE student.user_id = (SELECT auth.uid()) AND parent.live_session_id IS NOT NULL AND parent.completed_at IS NOT NULL
  AND parent.discarded_at IS NULL AND parent.expired_at IS NULL AND child.completed_at IS NOT NULL
  AND child.discarded_at IS NULL AND child.expired_at IS NULL
  AND EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = parent.live_session_id AND live.ended_at IS NOT NULL);

CREATE OR REPLACE VIEW public.vstudent_ucat_my_set_attempts
WITH (security_invoker = false)
AS
SELECT
  attempt.id,
  attempt.student_id,
  attempt.question_set_id,
  attempt.score_points,
  attempt.total_points,
  attempt.scaled_score,
  attempt.time_taken_seconds,
  attempt.student_ucat_mock_attempt_id,
  attempt.attempted_at,
  attempt.completed_at,
  attempt.set_time_limit_seconds,
  attempt.set_time_limit_at_exam_speed_seconds,
  attempt.set_speed,
  attempt.student_set_speed,
  attempt.student_exam_speed,
  attempt.was_timed,
  CASE WHEN attempt.live_session_id IS NULL OR EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = attempt.live_session_id AND live.ended_at IS NOT NULL) THEN attempt.content_snapshot ELSE NULL END AS content_snapshot,
  attempt.effective_timing_mode,
  attempt.effective_pace_multiplier,
  attempt.timing_source,
  attempt.study_plan_task_id
FROM public.student_question_set_attempts attempt
JOIN public.vstudent_ucat_access_context context
  ON context.student_id = attempt.student_id AND context.has_ucat_access;

CREATE OR REPLACE VIEW public.vstudent_ucat_my_mock_attempts
WITH (security_invoker = false)
AS
SELECT
  attempt.id,
  attempt.student_id,
  attempt.ucat_mock_id,
  attempt.attempted_at,
  attempt.completed_at,
  attempt.score_points,
  attempt.total_points,
  attempt.scaled_score,
  attempt.time_taken,
  attempt.mock_time_limit_seconds,
  attempt.mock_time_limit_at_exam_speed_seconds,
  attempt.student_mock_speed,
  CASE WHEN attempt.live_session_id IS NULL OR EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = attempt.live_session_id AND live.ended_at IS NOT NULL) THEN attempt.content_snapshot ELSE NULL END AS content_snapshot
FROM public.student_ucat_mock_attempts attempt
JOIN public.vstudent_ucat_access_context context
  ON context.student_id = attempt.student_id AND context.has_ucat_access;

CREATE OR REPLACE VIEW public.vstudent_ucat_my_question_attempts AS
SELECT
  attempt.id,
  attempt.student_id,
  attempt.student_question_set_attempt_id,
  attempt.student_practice_session_id,
  COALESCE(attempt.question_id, (attempt.content_snapshot#>>'{question,id}')::UUID) AS question_id,
  COALESCE(question.question_stem_id, (attempt.content_snapshot#>>'{stem,id}')::UUID) AS question_stem_id,
  COALESCE(question.index, (attempt.content_snapshot#>>'{question,index}')::INTEGER) AS question_index,
  COALESCE(question.question_text, attempt.content_snapshot#>'{question,questionText}') AS question_text,
  COALESCE(question.response_type, (attempt.content_snapshot#>>'{question,responseType}')::public.ucat_response_type) AS response_type,
  COALESCE(question.answer_scheme, (attempt.content_snapshot#>>'{question,answerScheme}')::public.ucat_answer_scheme) AS answer_scheme,
  COALESCE(question.time_burden_seconds, (attempt.content_snapshot#>>'{question,timeBurdenSeconds}')::INTEGER) AS time_burden_seconds,
  COALESCE(stem.stem_text, attempt.content_snapshot#>'{stem,stemText}') AS stem_text,
  COALESCE(stem.question_stem_category_id, (attempt.content_snapshot#>>'{stem,categoryId}')::UUID) AS question_stem_category_id,
  COALESCE(category.name, attempt.content_snapshot#>>'{stem,categoryName}') AS category_name,
  COALESCE(section.id, (attempt.content_snapshot#>>'{stem,sectionId}')::UUID) AS ucat_section_id,
  COALESCE(section.name, attempt.content_snapshot#>>'{stem,sectionName}') AS section_name,
  COALESCE(section.section_number, (attempt.content_snapshot#>>'{stem,sectionNumber}')::INTEGER) AS section_number,
  COALESCE(selected_option.answer_text, (
    SELECT option.value->'answerText'
    FROM jsonb_array_elements(COALESCE(attempt.content_snapshot->'answerOptions', '[]'::jsonb)) option(value)
    WHERE option.value->>'id' = attempt.answer_snapshot#>>'{response,selectedOptionId}'
    LIMIT 1
  )) AS selected_answer_text,
  attempt.answer_snapshot,
  CASE WHEN COALESCE(attempt.live_session_id, set_attempt.live_session_id, practice_session.live_session_id) IS NULL OR EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = COALESCE(attempt.live_session_id, set_attempt.live_session_id, practice_session.live_session_id) AND live.ended_at IS NOT NULL) THEN attempt.score ELSE NULL END AS score,
  attempt.is_flagged,
  attempt.is_submitted,
  attempt.attempted_at,
  attempt.time_spent_seconds,
  attempt.student_question_speed,
  attempt.was_timed,
  attempt.mode,
  CASE WHEN COALESCE(attempt.live_session_id, set_attempt.live_session_id, practice_session.live_session_id) IS NULL OR EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = COALESCE(attempt.live_session_id, set_attempt.live_session_id, practice_session.live_session_id) AND live.ended_at IS NOT NULL) THEN attempt.content_snapshot ELSE NULL END AS content_snapshot
FROM public.student_question_attempts attempt
JOIN public.vstudent_ucat_access_context context
  ON context.student_id = attempt.student_id AND context.has_ucat_access
LEFT JOIN public.student_question_set_attempts set_attempt
  ON set_attempt.id = attempt.student_question_set_attempt_id
LEFT JOIN public.student_practice_sessions practice_session
  ON practice_session.id = attempt.student_practice_session_id
LEFT JOIN public.ucat_questions question ON question.id = attempt.question_id
LEFT JOIN public.question_stems stem ON stem.id = question.question_stem_id
LEFT JOIN public.question_stem_categories category ON category.id = stem.question_stem_category_id
LEFT JOIN public.ucat_sections section ON section.id = stem.section_id
LEFT JOIN public.question_answer_options selected_option
  ON selected_option.id = (attempt.answer_snapshot#>>'{response,selectedOptionId}')::UUID
WHERE (attempt.student_question_set_attempt_id IS NULL OR set_attempt.discarded_at IS NULL)
  AND (attempt.student_practice_session_id IS NULL OR practice_session.discarded_at IS NULL);

CREATE OR REPLACE VIEW public.vstudent_ucat_my_practice_sessions
WITH (security_invoker = false)
AS
SELECT
  sps.id,
  sps.student_id,
  sps.ucat_section_id,
  us.name AS section_name,
  sps.section_key,
  CASE WHEN sps.live_session_id IS NULL OR EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = sps.live_session_id AND live.ended_at IS NOT NULL) THEN sps.stems_snapshot ELSE NULL END AS stems_snapshot,
  sps.score_points,
  sps.total_points,
  sps.question_count,
  sps.started_at,
  sps.completed_at,
  sps.unlimited
FROM public.student_practice_sessions sps
JOIN public.ucat_sections us ON us.id = sps.ucat_section_id
WHERE public.is_ucat_online_student()
  AND sps.student_id = public.current_student_id()
  AND NOT EXISTS (
    SELECT 1 FROM public.ucat_live_student_question_attempts embedded
    JOIN public.ucat_live_sessions live ON live.session_id = embedded.session_id
    WHERE embedded.id = sps.id AND embedded.module_block_id IS NOT NULL
      AND live.ended_at IS NULL
  );
