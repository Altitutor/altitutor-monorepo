CREATE OR REPLACE VIEW public.vtutor_ucat_live_student_set_progress WITH (security_barrier = true) AS
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id AS block_id, attempt.started_at, attempt.completed_at,
  COALESCE((SELECT count(*) FROM jsonb_each(attempt.responses) response
    WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string')
       OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb)), 0) AS answered_count,
  CASE WHEN attempt.id IS NULL THEN NULL ELSE jsonb_array_length(attempt.marking_snapshot) END AS question_count,
  CASE WHEN attempt.id IS NULL THEN NULL ELSE COALESCE((SELECT question.ordinality
    FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE question.value->>'question_id' = attempt.current_question_id::text), 1) END AS question_position,
  CASE WHEN attempt.completed_at IS NOT NULL THEN attempt.score_points WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_score_points ELSE NULL END AS score_points,
  CASE WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_correct_count ELSE NULL END AS correct_count,
  attempt.total_points,
  (presence.last_seen_at > now() - interval '35 seconds') IS TRUE AS present
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind = 'set'
LEFT JOIN public.ucat_live_student_set_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = roster.session_id AND presence.student_id = roster.student_id
UNION ALL
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id, attempt.started_at, attempt.completed_at,
  COALESCE((SELECT count(*) FROM jsonb_each(attempt.responses) response
    WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string')
       OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb)), 0),
  CASE WHEN attempt.id IS NULL THEN NULL ELSE jsonb_array_length(attempt.marking_snapshot) END,
  CASE WHEN attempt.id IS NULL THEN NULL ELSE COALESCE((SELECT question.ordinality FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE question.value->>'question_id' = attempt.current_question_id::text), 1) END,
  CASE WHEN attempt.completed_at IS NOT NULL THEN attempt.score_points WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_score_points ELSE NULL END,
  CASE WHEN attempt.current_score_responses = attempt.responses THEN attempt.current_correct_count ELSE NULL END,
  attempt.total_points, (presence.last_seen_at > now() - interval '35 seconds') IS TRUE
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind IN ('question', 'stem')
LEFT JOIN public.ucat_live_student_question_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = roster.session_id AND presence.student_id = roster.student_id
UNION ALL
SELECT roster.session_id, roster.student_id, roster.student_first_name, roster.student_last_name,
  block.id, attempt.started_at, attempt.completed_at,
  COALESCE((SELECT count(*) FROM jsonb_each(attempt.responses) section
    CROSS JOIN LATERAL jsonb_each(section.value) response
    WHERE (response.value->>'kind' = 'single_select' AND jsonb_typeof(response.value->'selectedOptionId') = 'string')
       OR (response.value->>'kind' = 'placement' AND response.value->'placements' <> '{}'::jsonb)), 0),
  CASE WHEN attempt.id IS NULL THEN NULL ELSE jsonb_array_length(attempt.marking_snapshot) END,
  (SELECT question.ordinality FROM jsonb_array_elements(attempt.marking_snapshot) WITH ORDINALITY question(value, ordinality)
    WHERE question.value->>'question_id' = attempt.current_question_id::text),
  published.score_points, NULL::integer, published.total_points,
  (presence.last_seen_at > now() - interval '35 seconds') IS TRUE
FROM public.vtutor_operational_sessions_students roster
JOIN public.ucat_live_sessions live ON live.session_id = roster.session_id AND live.ended_at IS NULL
JOIN public.ucat_live_session_blocks block ON block.id = live.active_block_id AND block.resource_kind = 'mock'
LEFT JOIN public.ucat_live_student_mock_attempts attempt ON attempt.block_id = block.id AND attempt.student_id = roster.student_id
LEFT JOIN public.student_ucat_mock_attempts published ON published.id = attempt.id AND published.student_id = roster.student_id AND attempt.completed_at IS NOT NULL
LEFT JOIN public.ucat_live_student_presence presence ON presence.session_id = roster.session_id AND presence.student_id = roster.student_id;
