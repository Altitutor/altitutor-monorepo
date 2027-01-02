ALTER FUNCTION public.get_student_ucat_section_progress_summary(integer)
  RENAME TO get_student_ucat_section_progress_summary_entitled;

CREATE FUNCTION public.get_student_ucat_section_progress_summary(p_section_number integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
  v_student_id uuid;
BEGIN
  v_result := public.get_student_ucat_section_progress_summary_entitled(p_section_number);
  IF v_result IS NOT NULL THEN
    RETURN v_result;
  END IF;

  SELECT student.id INTO v_student_id FROM public.students student
  WHERE student.user_id = (SELECT auth.uid());
  IF v_student_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.student_question_set_attempts attempt
    WHERE attempt.student_id = v_student_id AND attempt.live_session_id IS NOT NULL
      AND attempt.completed_at IS NOT NULL AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL
    UNION ALL
    SELECT 1 FROM public.student_practice_sessions practice
    WHERE practice.student_id = v_student_id AND practice.live_session_id IS NOT NULL
      AND practice.completed_at IS NOT NULL AND practice.discarded_at IS NULL AND practice.expired_at IS NULL
  ) THEN
    RETURN NULL;
  END IF;

  RETURN (
    WITH selected_section AS (
      SELECT id, name, section_number FROM public.ucat_sections WHERE section_number = p_section_number
    ), eligible_answers AS (
      SELECT answer.id, answer.question_id, answer.score, answer.attempted_at,
        coalesce(question.answer_scheme, (answer.content_snapshot #>> '{question,answerScheme}')::public.ucat_answer_scheme) AS answer_scheme,
        coalesce(stem.id, (answer.content_snapshot #>> '{stem,id}')::uuid) AS stem_id,
        coalesce(stem.question_stem_category_id, (answer.content_snapshot #>> '{stem,categoryId}')::uuid) AS category_id,
        coalesce(stem.section_id, (answer.content_snapshot #>> '{stem,sectionId}')::uuid) AS section_id
      FROM public.student_question_attempts answer
      LEFT JOIN public.student_question_set_attempts set_attempt ON set_attempt.id = answer.student_question_set_attempt_id
      LEFT JOIN public.student_practice_sessions practice ON practice.id = answer.student_practice_session_id
      LEFT JOIN public.ucat_questions question ON question.id = answer.question_id
      LEFT JOIN public.question_stems stem ON stem.id = question.question_stem_id
      WHERE answer.student_id = v_student_id AND answer.is_submitted AND (
        (set_attempt.student_id = v_student_id AND set_attempt.live_session_id IS NOT NULL
          AND set_attempt.completed_at IS NOT NULL AND set_attempt.discarded_at IS NULL AND set_attempt.expired_at IS NULL)
        OR (practice.student_id = v_student_id AND practice.live_session_id IS NOT NULL
          AND practice.completed_at IS NOT NULL AND practice.discarded_at IS NULL AND practice.expired_at IS NULL)
      )
    ), ranked_answers AS (
      SELECT answer.*, row_number() OVER (PARTITION BY answer.question_id ORDER BY answer.score DESC NULLS LAST, answer.attempted_at DESC, answer.id DESC) AS question_rank
      FROM eligible_answers answer JOIN selected_section section ON section.id = answer.section_id
    ), best_answers AS (
      SELECT answer.*, row_number() OVER (PARTITION BY answer.stem_id ORDER BY answer.question_id) AS stem_question_rank
      FROM ranked_answers answer WHERE answer.question_rank = 1
    ), progress AS (
      SELECT category_id,
        coalesce(sum(CASE WHEN answer_scheme = 'situational_judgement_most_least' THEN score / 8 ELSE score END), 0) AS correct_score,
        sum(CASE WHEN answer_scheme = 'decision_making_binary_placement' THEN CASE WHEN stem_question_rank = 1 THEN 2 ELSE 0 END ELSE 1 END)::integer AS max_score
      FROM best_answers GROUP BY category_id
    ), category_rows AS (
      SELECT category.id::text AS category_id, coalesce(category.name, 'Unknown') AS category_name,
        coalesce(progress.correct_score, 0) AS correct_score, coalesce(progress.max_score, 0) AS max_score,
        coalesce(counts.total_questions, 0)::integer AS total_public_questions
      FROM public.question_stem_categories category
      JOIN selected_section section ON section.id = category.ucat_section_id
      LEFT JOIN progress ON progress.category_id = category.id
      LEFT JOIN public.ucat_public_question_counts_cache counts ON counts.question_stem_category_id = category.id AND counts.section_id = section.id
      UNION ALL
      SELECT '__uncategorized__', 'Uncategorized', progress.correct_score, progress.max_score, 0
      FROM progress WHERE progress.category_id IS NULL AND progress.max_score > 0
    ), category_payload AS (
      SELECT coalesce(jsonb_agg(jsonb_build_object('categoryId', category_id, 'categoryName', category_name,
        'correctScore', correct_score, 'maxScore', max_score,
        'percentage', CASE WHEN max_score > 0 THEN round(correct_score::numeric / max_score * 100)::integer ELSE 0 END,
        'totalPublicQuestions', total_public_questions) ORDER BY category_name), '[]'::jsonb) AS categories
      FROM category_rows
    ), totals AS (
      SELECT coalesce(sum(correct_score), 0) AS correct_score, coalesce(sum(max_score), 0)::integer AS max_score FROM progress
    ), question_totals AS (
      SELECT coalesce(sum(cache.total_questions), 0)::integer AS total_questions
      FROM public.ucat_public_question_counts_cache cache JOIN selected_section section ON section.id = cache.section_id
    ), set_totals AS (
      SELECT count(*)::integer AS total_sets, count(*) FILTER (WHERE coalesce(question_set.time_limit_seconds, 0) > 0)::integer AS timed_sets
      FROM public.question_sets question_set JOIN selected_section section ON section.id = question_set.section_id
      LEFT JOIN public.ucat_mocks parent ON parent.id = question_set.mock_id
      WHERE question_set.deleted_at IS NULL AND question_set.status = 'published' AND question_set.access_scope = 'public'
        AND (parent.id IS NULL OR parent.deleted_at IS NOT NULL OR parent.status IS DISTINCT FROM 'published')
    ), completed_sets AS (
      SELECT count(DISTINCT attempt.question_set_id)::integer AS total_completed,
        count(DISTINCT attempt.question_set_id) FILTER (WHERE NOT attempt.was_timed)::integer AS untimed_completed,
        count(DISTINCT attempt.question_set_id) FILTER (WHERE attempt.was_timed)::integer AS timed_completed
      FROM public.student_question_set_attempts attempt
      JOIN public.question_sets question_set ON question_set.id = attempt.question_set_id
      JOIN selected_section section ON section.id = question_set.section_id
      WHERE attempt.student_id = v_student_id AND attempt.live_session_id IS NOT NULL
        AND attempt.completed_at IS NOT NULL AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL
    )
    SELECT jsonb_build_object('section', jsonb_build_object('sectionId', section.id, 'sectionName', section.name,
      'sectionNumber', section.section_number, 'correctScore', totals.correct_score, 'maxScore', totals.max_score,
      'percentage', CASE WHEN totals.max_score > 0 THEN round(totals.correct_score::numeric / totals.max_score * 100)::integer ELSE 0 END,
      'totalPublicQuestions', question_totals.total_questions),
      'categoryProgress', category_payload.categories, 'totalPublicSets', set_totals.total_sets,
      'totalPublicUntimedSets', set_totals.total_sets - set_totals.timed_sets, 'totalPublicTimedSets', set_totals.timed_sets,
      'setsCompleted', completed_sets.total_completed, 'untimedSetsCompleted', completed_sets.untimed_completed,
      'timedSetsCompleted', completed_sets.timed_completed)
    FROM selected_section section CROSS JOIN totals CROSS JOIN question_totals CROSS JOIN category_payload
      CROSS JOIN set_totals CROSS JOIN completed_sets
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_student_ucat_section_progress_summary(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_ucat_section_progress_summary(integer) TO authenticated;
