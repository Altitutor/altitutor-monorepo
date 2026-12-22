CREATE OR REPLACE FUNCTION public.ucat_live_tutor_progress(p_actor_user_id uuid, p_session_id uuid, p_student_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE student_user_id uuid; result jsonb;
BEGIN
  SELECT student.user_id INTO student_user_id
  FROM public.sessions session
  JOIN public.subjects subject ON subject.id = session.subject_id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  JOIN public.staff tutor ON tutor.id = assignment.staff_id
  JOIN public.sessions_students roster ON roster.session_id = session.id
  JOIN public.students student ON student.id = roster.student_id
  WHERE session.id = p_session_id AND session.status = 'ACTIVE' AND session.calendar_tombstone_until IS NULL
    AND subject.name = 'UCAT' AND tutor.user_id = p_actor_user_id
    AND tutor.role IN ('TUTOR', 'ADMINSTAFF') AND tutor.status IN ('ACTIVE', 'TRIAL')
    AND NOT assignment.planned_absence AND roster.student_id = p_student_id;
  IF student_user_id IS NULL THEN RAISE EXCEPTION 'Student or tutor not assigned to this UCAT session' USING ERRCODE = '42501'; END IF;
  SELECT jsonb_build_object(
    'sectionSummaries', (
      WITH ranked AS (
        SELECT progress.*, row_number() OVER (PARTITION BY progress.section_id, progress.question_stem_id ORDER BY progress.question_id) AS stem_rank
        FROM public.student_ucat_question_progress progress
        JOIN public.ucat_questions question ON question.id = progress.question_id AND question.deleted_at IS NULL
        JOIN public.question_stems stem ON stem.id = progress.question_stem_id AND stem.deleted_at IS NULL
        WHERE progress.student_id = p_student_id
      ), scores AS (
        SELECT section_id, category_id, sum(CASE WHEN answer_scheme = 'situational_judgement_most_least' THEN best_score / 8 ELSE best_score END) AS correct_score,
          sum(CASE WHEN answer_scheme = 'decision_making_binary_placement' THEN CASE WHEN stem_rank = 1 THEN 2 ELSE 0 END ELSE 1 END)::integer AS max_score
        FROM ranked GROUP BY section_id, category_id
      )
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'section', jsonb_build_object('sectionId', section.id, 'sectionName', section.name, 'sectionNumber', section.section_number,
          'correctScore', coalesce(totals.correct_score, 0), 'maxScore', coalesce(totals.max_score, 0),
          'percentage', CASE WHEN coalesce(totals.max_score, 0) > 0 THEN round(totals.correct_score::numeric * 100 / totals.max_score)::integer ELSE 0 END),
        'categoryProgress', coalesce(categories.items, '[]'::jsonb)
      ) ORDER BY section.section_number), '[]'::jsonb)
      FROM public.ucat_sections section
      LEFT JOIN LATERAL (SELECT sum(correct_score) AS correct_score, sum(max_score) AS max_score FROM scores WHERE section_id = section.id) totals ON true
      LEFT JOIN LATERAL (SELECT jsonb_agg(jsonb_build_object('categoryId', coalesce(category.id::text, '__uncategorized__'), 'categoryName', coalesce(category.name, 'Uncategorized'),
        'correctScore', scores.correct_score, 'maxScore', scores.max_score,
        'percentage', CASE WHEN scores.max_score > 0 THEN round(scores.correct_score::numeric * 100 / scores.max_score)::integer ELSE 0 END) ORDER BY category.name NULLS LAST) AS items
        FROM scores LEFT JOIN public.question_stem_categories category ON category.id = scores.category_id WHERE scores.section_id = section.id) categories ON true
      WHERE section.section_number BETWEEN 1 AND 4
    ),
    'setAttempts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', attempt.id, 'attemptedAt', attempt.attempted_at, 'completedAt', attempt.completed_at,
      'questionSetId', attempt.question_set_id, 'questionSetName', public.ucat_question_set_catalog_name(attempt.question_set_id),
      'studentUcatMockAttemptId', attempt.student_ucat_mock_attempt_id, 'liveSessionId', attempt.live_session_id,
      'wasTimed', attempt.was_timed, 'scaledScore', attempt.scaled_score, 'sectionId', question_set.section_id,
      'scorePoints', attempt.score_points, 'totalPoints', attempt.total_points, 'timeTakenSeconds', attempt.time_taken_seconds,
      'setTimeLimitSeconds', attempt.set_time_limit_seconds, 'effectivePace', attempt.effective_pace_multiplier,
      'studentSetSpeed', attempt.student_set_speed, 'studentExamSpeed', attempt.student_exam_speed,
      'reviewCompletedAt', review.completed_at) ORDER BY attempt.attempted_at), '[]'::jsonb)
      FROM public.student_question_set_attempts attempt JOIN public.question_sets question_set ON question_set.id = attempt.question_set_id
      LEFT JOIN public.student_ucat_mock_attempts mock ON mock.id = attempt.student_ucat_mock_attempt_id
      LEFT JOIN public.student_ucat_attempt_reviews review ON review.student_id = attempt.student_id AND review.attempt_type = 'set_attempt' AND review.attempt_id = attempt.id
      WHERE attempt.student_id = p_student_id AND attempt.completed_at IS NOT NULL AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL
        AND (attempt.student_ucat_mock_attempt_id IS NULL OR (mock.completed_at IS NOT NULL AND mock.discarded_at IS NULL AND mock.expired_at IS NULL))),
    'practiceAttempts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', attempt.id, 'attemptedAt', attempt.started_at, 'completedAt', attempt.completed_at,
      'ucatSectionId', attempt.ucat_section_id, 'sectionName', section.name, 'scorePoints', attempt.score_points, 'totalPoints', attempt.total_points,
      'questionCount', attempt.question_count, 'timeTakenSeconds', extract(epoch FROM (attempt.completed_at - attempt.started_at))::integer,
      'unlimited', attempt.unlimited, 'reviewCompletedAt', review.completed_at) ORDER BY attempt.started_at), '[]'::jsonb)
      FROM public.student_practice_sessions attempt JOIN public.ucat_sections section ON section.id = attempt.ucat_section_id
      LEFT JOIN public.student_ucat_attempt_reviews review ON review.student_id = attempt.student_id AND review.attempt_type = 'practice_session' AND review.attempt_id = attempt.id
      WHERE attempt.student_id = p_student_id AND attempt.completed_at IS NOT NULL AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL),
    'questionAttempts', (SELECT coalesce(jsonb_agg(jsonb_build_object('attemptedAt', attempt.attempted_at) ORDER BY attempt.attempted_at), '[]'::jsonb)
      FROM public.student_question_attempts attempt
      LEFT JOIN public.student_question_set_attempts set_attempt ON set_attempt.id = attempt.student_question_set_attempt_id
      LEFT JOIN public.student_ucat_mock_attempts mock ON mock.id = set_attempt.student_ucat_mock_attempt_id
      LEFT JOIN public.student_practice_sessions practice ON practice.id = attempt.student_practice_session_id
      WHERE attempt.student_id = p_student_id AND attempt.is_submitted AND (
        (attempt.student_question_set_attempt_id IS NULL AND attempt.student_practice_session_id IS NULL)
        OR (set_attempt.completed_at IS NOT NULL AND set_attempt.discarded_at IS NULL AND set_attempt.expired_at IS NULL
          AND (set_attempt.student_ucat_mock_attempt_id IS NULL OR (mock.completed_at IS NOT NULL AND mock.discarded_at IS NULL AND mock.expired_at IS NULL)))
        OR (practice.completed_at IS NOT NULL AND practice.discarded_at IS NULL AND practice.expired_at IS NULL))),
    'mockAttempts', (SELECT coalesce(jsonb_agg(jsonb_build_object('attemptedAt', attempt.attempted_at, 'completedAt', attempt.completed_at, 'scaledScore', attempt.scaled_score) ORDER BY attempt.attempted_at), '[]'::jsonb)
      FROM public.student_ucat_mock_attempts attempt WHERE attempt.student_id = p_student_id AND attempt.completed_at IS NOT NULL AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL),
    'projectionSnapshots', (SELECT coalesce(jsonb_agg(jsonb_build_object('date', snapshot.snapshot_date, 'confidence', snapshot.confidence, 'sectionEstimates', snapshot.section_estimates) ORDER BY snapshot.snapshot_date), '[]'::jsonb)
      FROM public.ucat_score_projection_snapshots snapshot WHERE snapshot.student_id = p_student_id)
  ) INTO result;
  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.ucat_live_tutor_progress(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_tutor_progress(uuid,uuid,uuid) TO service_role;
