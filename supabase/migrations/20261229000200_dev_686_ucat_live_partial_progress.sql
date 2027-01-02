CREATE FUNCTION public.ucat_count_saved_answers(p_responses jsonb)
RETURNS integer
LANGUAGE sql IMMUTABLE STRICT SET search_path = ''
AS $$
  SELECT count(*)::integer
  FROM jsonb_each(p_responses) AS response(question_id, value)
  WHERE jsonb_typeof(value->'selectedOptionId') = 'string'
    OR (jsonb_typeof(value->'placements') = 'object' AND value->'placements' <> '{}'::jsonb);
$$;
REVOKE ALL ON FUNCTION public.ucat_count_saved_answers(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_count_saved_answers(jsonb) TO authenticated, service_role;

CREATE INDEX ucat_live_student_set_attempts_student_started_idx
  ON public.ucat_live_student_set_attempts (student_id, started_at);
CREATE INDEX ucat_live_student_question_attempts_student_started_idx
  ON public.ucat_live_student_question_attempts (student_id, started_at);
CREATE INDEX ucat_live_student_mock_attempts_student_started_idx
  ON public.ucat_live_student_mock_attempts (student_id, started_at);

ALTER TABLE public.ucat_live_session_blocks ADD COLUMN last_departed_at timestamptz;

CREATE FUNCTION public.ucat_live_record_block_departure()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE public.ucat_live_session_blocks SET last_departed_at = clock_timestamp()
  WHERE id = OLD.active_block_id AND session_id = NEW.session_id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_record_block_departure() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER ucat_live_record_block_departure
AFTER UPDATE OF active_block_id ON public.ucat_live_sessions
FOR EACH ROW WHEN (OLD.active_block_id IS NOT NULL AND OLD.active_block_id IS DISTINCT FROM NEW.active_block_id)
EXECUTE FUNCTION public.ucat_live_record_block_departure();

-- Moving on exposes partial activity metadata. Answers are reviewable after End.
CREATE VIEW public.vstudent_ucat_partial_session_attempts
WITH (security_barrier = true, security_invoker = false) AS
WITH departed_blocks AS (
  SELECT assignment.student_id, live.session_id, block.id AS block_id,
    coalesce(
      block.last_departed_at,
      CASE WHEN block.id = live.active_block_id THEN live.ended_at ELSE block.visited_at END
    ) AS activity_at,
    live.ended_at IS NOT NULL AS review_available
  FROM public.students student
  JOIN public.sessions_students assignment ON assignment.student_id = student.id
  JOIN public.ucat_live_sessions live ON live.session_id = assignment.session_id
  JOIN public.sessions session ON session.id = live.session_id
  JOIN public.ucat_live_session_blocks block ON block.session_id = live.session_id
  WHERE student.user_id = (SELECT auth.uid())
    AND block.visited_at IS NOT NULL
    AND (live.ended_at IS NOT NULL OR block.last_departed_at IS NOT NULL
      OR block.id IS DISTINCT FROM live.active_block_id)
    AND session.status = 'ACTIVE'
    AND session.calendar_tombstone_until IS NULL
)
SELECT 'set'::text AS source, attempt.id, live.session_id AS live_session_id,
  attempt.block_id, NULL::uuid AS module_block_id,
  section.id AS section_id, section.name AS section_name,
  attempt.question_set_id AS resource_id,
  coalesce(to_jsonb(attempt.set_content_snapshot->>'catalogName'), attempt.set_content_snapshot->'name') AS resource_name,
  attempt.started_at AS attempted_at, live.activity_at, live.review_available,
  attempt.deadline_at IS NOT NULL AS was_timed,
  public.ucat_count_saved_answers(attempt.responses) AS answered_count,
  jsonb_array_length(attempt.marking_snapshot) AS question_count
FROM departed_blocks live
JOIN public.ucat_live_student_set_attempts attempt USING (session_id, student_id, block_id)
LEFT JOIN public.ucat_sections section ON section.id = (attempt.marking_snapshot #>> '{0,content_snapshot,stem,sectionId}')::uuid
WHERE attempt.completed_at IS NULL
  AND public.ucat_count_saved_answers(attempt.responses) > 0
UNION ALL
SELECT 'practice', attempt.id, live.session_id, attempt.block_id, attempt.module_block_id,
  section.id, section.name, section.id,
  to_jsonb(CASE WHEN attempt.module_block_id IS NOT NULL THEN 'Learning module questions' ELSE section.name END),
  attempt.started_at, live.activity_at, live.review_available, false,
  public.ucat_count_saved_answers(attempt.responses),
  jsonb_array_length(attempt.marking_snapshot)
FROM departed_blocks live
JOIN public.ucat_live_student_question_attempts attempt USING (session_id, student_id, block_id)
JOIN public.ucat_sections section ON section.id = (attempt.marking_snapshot #>> '{0,content_snapshot,stem,sectionId}')::uuid
WHERE attempt.completed_at IS NULL
  AND public.ucat_count_saved_answers(attempt.responses) > 0
UNION ALL
SELECT 'mock', attempt.id, live.session_id, attempt.block_id, NULL::uuid,
  NULL::uuid, NULL::text, attempt.mock_id, attempt.mock_content_snapshot->'name',
  attempt.started_at, live.activity_at, live.review_available,
  EXISTS (SELECT 1 FROM jsonb_array_elements(attempt.segments) segment
    WHERE segment->>'type' = 'questions' AND (segment->>'duration_seconds')::integer > 0),
  answered.count, jsonb_array_length(attempt.marking_snapshot)
FROM departed_blocks live
JOIN public.ucat_live_student_mock_attempts attempt USING (session_id, student_id, block_id)
CROSS JOIN LATERAL (
  SELECT coalesce(sum(public.ucat_count_saved_answers(response.value)), 0)::integer AS count
  FROM jsonb_each(attempt.responses) response
) answered
WHERE attempt.completed_at IS NULL AND answered.count > 0;

REVOKE ALL ON public.vstudent_ucat_partial_session_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vstudent_ucat_partial_session_attempts TO authenticated, service_role;

-- Partial activity is available to the history browser without entering completed
-- attempt aggregates, the self-study attempt slot, or score projection evidence.
CREATE VIEW public.vstudent_ucat_progress_attempt_activity
WITH (security_barrier = true, security_invoker = false) AS
SELECT history.*, coalesce(history.completed_at, history.attempted_at) AS activity_at,
  NULL::uuid AS partial_live_session_id, NULL::integer AS partial_answered_count,
  NULL::boolean AS partial_review_available
FROM public.vstudent_ucat_progress_attempt_history_live history
UNION ALL
SELECT partial.source, partial.id, partial.section_id, partial.section_name,
  partial.resource_id, partial.resource_name, false, partial.attempted_at, NULL::timestamptz,
  NULL::numeric, NULL::numeric, NULL::numeric, NULL::integer, NULL::integer,
  NULL::numeric, NULL::numeric, partial.was_timed, partial.question_count,
  NULL::numeric, NULL::numeric, NULL::text,
  partial.activity_at, partial.live_session_id, partial.answered_count, partial.review_available
FROM public.vstudent_ucat_partial_session_attempts partial;

REVOKE ALL ON public.vstudent_ucat_progress_attempt_activity FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vstudent_ucat_progress_attempt_activity TO authenticated, service_role;

CREATE VIEW public.vstudent_ucat_session_progress_sections
WITH (security_barrier = true, security_invoker = false) AS
SELECT id, section_number FROM public.vstudent_ucat_live_completed_sections
UNION
SELECT section.id, section.section_number
FROM public.vstudent_ucat_partial_session_attempts attempt
JOIN public.ucat_sections section ON section.id = attempt.section_id;

REVOKE ALL ON public.vstudent_ucat_session_progress_sections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vstudent_ucat_session_progress_sections TO authenticated, service_role;

ALTER TABLE public.ucat_live_student_set_attempts
  ADD COLUMN answer_activity jsonb NOT NULL DEFAULT '{}', ADD COLUMN last_response_at timestamptz;
ALTER TABLE public.ucat_live_student_question_attempts
  ADD COLUMN answer_activity jsonb NOT NULL DEFAULT '{}', ADD COLUMN last_response_at timestamptz;
ALTER TABLE public.ucat_live_student_mock_attempts
  ADD COLUMN answer_activity jsonb NOT NULL DEFAULT '{}', ADD COLUMN last_response_at timestamptz;

CREATE FUNCTION public.ucat_live_nonblank_answer_keys(p_responses jsonb, p_mock boolean)
RETURNS TABLE (answer_key text)
LANGUAGE sql STABLE STRICT SET search_path = ''
AS $$
  WITH responses AS (
    SELECT answer.key, answer.value
    FROM jsonb_each(CASE WHEN NOT p_mock THEN p_responses ELSE '{}'::jsonb END) answer
    UNION ALL
    SELECT section.key || ':' || answer.key, answer.value
    FROM jsonb_each(CASE WHEN p_mock THEN p_responses ELSE '{}'::jsonb END) section
    CROSS JOIN LATERAL jsonb_each(section.value) answer
  )
  SELECT key FROM responses
  WHERE jsonb_typeof(value->'selectedOptionId') = 'string'
    OR (jsonb_typeof(value->'placements') = 'object' AND value->'placements' <> '{}'::jsonb);
$$;
REVOKE ALL ON FUNCTION public.ucat_live_nonblank_answer_keys(jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_nonblank_answer_keys(jsonb, boolean) TO service_role;

ALTER TABLE public.student_question_attempts ADD COLUMN live_practice_subscription_id text;

CREATE FUNCTION public.ucat_live_practice_subscription_id(p_student_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT subscription.stripe_subscription_id
  FROM public.student_subscriptions subscription
  JOIN public.students student ON student.id = subscription.student_id
  WHERE subscription.student_id = p_student_id
    AND subscription.subject_id = public.get_ucat_subject_id()
    AND subscription.status IN ('active', 'trialing', 'past_due')
    AND student.deleted_at IS NULL
    AND student.ucat_online_tier_override IS DISTINCT FROM 'force_free';
$$;
REVOKE ALL ON FUNCTION public.ucat_live_practice_subscription_id(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_practice_subscription_id(uuid) TO service_role;

CREATE FUNCTION public.ucat_live_stamp_answer_times()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  saved_at timestamptz := clock_timestamp();
  is_mock boolean := TG_TABLE_NAME = 'ucat_live_student_mock_attempts';
  practice_subscription_id text := public.ucat_live_practice_subscription_id(NEW.student_id);
BEGIN
  -- Keep the first answer's date and Stripe subscription when edited or cleared.
  -- Legacy answers keep the attempt date and have no proven paid eligibility.
  NEW.answer_activity := OLD.answer_activity || coalesce((
    SELECT jsonb_object_agg(current_answer.answer_key, jsonb_build_object(
      'saved_at', CASE WHEN previous.answer_key IS NULL THEN saved_at ELSE OLD.started_at END,
      'subscription_id', CASE WHEN previous.answer_key IS NULL THEN practice_subscription_id END
    ))
    FROM public.ucat_live_nonblank_answer_keys(NEW.responses, is_mock) current_answer
    LEFT JOIN public.ucat_live_nonblank_answer_keys(OLD.responses, is_mock) previous USING (answer_key)
    WHERE NOT OLD.answer_activity ? current_answer.answer_key
  ), '{}'::jsonb);
  NEW.last_response_at := saved_at;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_stamp_answer_times() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER ucat_live_stamp_set_answer_times
BEFORE UPDATE OF responses ON public.ucat_live_student_set_attempts
FOR EACH ROW WHEN (OLD.responses IS DISTINCT FROM NEW.responses) EXECUTE FUNCTION public.ucat_live_stamp_answer_times();
CREATE TRIGGER ucat_live_stamp_question_answer_times
BEFORE UPDATE OF responses ON public.ucat_live_student_question_attempts
FOR EACH ROW WHEN (OLD.responses IS DISTINCT FROM NEW.responses) EXECUTE FUNCTION public.ucat_live_stamp_answer_times();
CREATE TRIGGER ucat_live_stamp_mock_answer_times
BEFORE UPDATE OF responses ON public.ucat_live_student_mock_attempts
FOR EACH ROW WHEN (OLD.responses IS DISTINCT FROM NEW.responses) EXECUTE FUNCTION public.ucat_live_stamp_answer_times();

CREATE FUNCTION public.ucat_live_count_answers_between(
  p_responses jsonb, p_answer_activity jsonb, p_subscription_id text,
  p_from timestamptz, p_until timestamptz, p_mock boolean
)
RETURNS bigint
LANGUAGE sql STABLE STRICT SET search_path = ''
AS $$
  SELECT count(*)
  FROM public.ucat_live_nonblank_answer_keys(p_responses, p_mock) answer
  CROSS JOIN LATERAL (SELECT p_answer_activity->answer.answer_key AS activity) saved
  WHERE saved.activity->>'subscription_id' = p_subscription_id
    AND (saved.activity->>'saved_at')::timestamptz >= p_from
    AND (saved.activity->>'saved_at')::timestamptz < p_until;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_count_answers_between(jsonb, jsonb, text, timestamptz, timestamptz, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_count_answers_between(jsonb, jsonb, text, timestamptz, timestamptz, boolean) TO service_role;

CREATE FUNCTION public.ucat_live_keep_published_answer_time()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  activity jsonb;
BEGIN
  -- Preserve the date across publication so a response stays allocated to the
  -- same practice day as its live copy.
  IF NEW.student_practice_session_id IS NOT NULL THEN
    SELECT attempt.answer_activity->NEW.question_id::text INTO activity
    FROM public.ucat_live_student_question_attempts attempt
    WHERE attempt.id = NEW.student_practice_session_id AND attempt.student_id = NEW.student_id;
  ELSIF NEW.student_question_set_attempt_id IS NOT NULL THEN
    SELECT coalesce(
      standalone.answer_activity->NEW.question_id::text,
      mock.answer_activity->(published.question_set_id::text || ':' || NEW.question_id::text)
    ) INTO activity
    FROM public.student_question_set_attempts published
    LEFT JOIN public.ucat_live_student_set_attempts standalone ON standalone.id = published.id
    LEFT JOIN public.ucat_live_student_mock_attempts mock ON mock.id = published.student_ucat_mock_attempt_id
    WHERE published.id = NEW.student_question_set_attempt_id AND published.student_id = NEW.student_id
      AND published.live_session_id IS NOT NULL;
  END IF;
  NEW.attempted_at := coalesce((activity->>'saved_at')::timestamptz, NEW.attempted_at);
  NEW.live_practice_subscription_id := activity->>'subscription_id';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_keep_published_answer_time() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER ucat_live_keep_published_answer_time
BEFORE INSERT ON public.student_question_attempts
FOR EACH ROW WHEN (NEW.is_submitted AND (NEW.live_session_id IS NOT NULL OR NEW.student_question_set_attempt_id IS NOT NULL))
EXECUTE FUNCTION public.ucat_live_keep_published_answer_time();

CREATE OR REPLACE FUNCTION public.count_submitted_attempts_today(
  p_student_id uuid,
  p_timezone text DEFAULT 'Australia/Adelaide'
)
RETURNS bigint
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH local_day AS (
    SELECT date_trunc('day', now() AT TIME ZONE p_timezone) AS start_at
  ),
  today AS (
    SELECT start_at AT TIME ZONE p_timezone AS start_at,
      (start_at + interval '1 day') AT TIME ZONE p_timezone AS end_at,
      public.ucat_live_practice_subscription_id(p_student_id) AS subscription_id
    FROM local_day
  ),
  saved_answers AS (
    SELECT count(*) AS count
    FROM public.student_question_attempts attempt CROSS JOIN today
    WHERE attempt.student_id = p_student_id
      AND attempt.is_submitted
      AND attempt.attempted_at >= today.start_at AND attempt.attempted_at < today.end_at
      AND (
        attempt.live_practice_subscription_id = today.subscription_id
        OR (
          attempt.live_session_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM public.student_question_set_attempts parent
            WHERE parent.id = attempt.student_question_set_attempt_id AND parent.live_session_id IS NOT NULL
          )
        )
      )
      AND (
        jsonb_typeof(attempt.answer_snapshot #> '{response,selectedOptionId}') = 'string'
        OR (jsonb_typeof(attempt.answer_snapshot #> '{response,placements}') = 'object'
          AND attempt.answer_snapshot #> '{response,placements}' <> '{}'::jsonb)
      )
    UNION ALL
    SELECT public.ucat_live_count_answers_between(attempt.responses, attempt.answer_activity, today.subscription_id, today.start_at, today.end_at, false)
    FROM public.ucat_live_student_set_attempts attempt CROSS JOIN today
    WHERE attempt.student_id = p_student_id
      AND greatest(attempt.started_at, attempt.last_response_at) >= today.start_at
      AND attempt.started_at < today.end_at
      AND NOT EXISTS (SELECT 1 FROM public.student_question_set_attempts published WHERE published.id = attempt.id)
    UNION ALL
    SELECT public.ucat_live_count_answers_between(attempt.responses, attempt.answer_activity, today.subscription_id, today.start_at, today.end_at, false)
    FROM public.ucat_live_student_question_attempts attempt CROSS JOIN today
    WHERE attempt.student_id = p_student_id
      AND greatest(attempt.started_at, attempt.last_response_at) >= today.start_at
      AND attempt.started_at < today.end_at
      AND NOT EXISTS (SELECT 1 FROM public.student_practice_sessions published WHERE published.id = attempt.id)
    UNION ALL
    SELECT public.ucat_live_count_answers_between(attempt.responses, attempt.answer_activity, today.subscription_id, today.start_at, today.end_at, true)
    FROM public.ucat_live_student_mock_attempts attempt CROSS JOIN today
    WHERE attempt.student_id = p_student_id
      AND greatest(attempt.started_at, attempt.last_response_at) >= today.start_at
      AND attempt.started_at < today.end_at
      AND NOT EXISTS (SELECT 1 FROM public.student_ucat_mock_attempts published WHERE published.id = attempt.id)
  )
  SELECT coalesce(sum(count), 0)::bigint FROM saved_answers;
$$;

COMMENT ON FUNCTION public.count_submitted_attempts_today(uuid, text) IS
  'Count nonblank submitted self-study answers and saved live answers once each for practice-day discounts.';

-- A grant consumes the answers eligible for the same Stripe subscription that
-- will receive its invoice item. Both reads share this statement's snapshot.
CREATE FUNCTION public.count_submitted_attempts_for_practice_subscription(
  p_student_id uuid,
  p_timezone text,
  p_stripe_subscription_id text
)
RETURNS bigint
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT CASE
    WHEN public.ucat_live_practice_subscription_id(p_student_id) = p_stripe_subscription_id
    THEN public.count_submitted_attempts_today(p_student_id, p_timezone)
  END;
$$;
REVOKE ALL ON FUNCTION public.count_submitted_attempts_for_practice_subscription(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.count_submitted_attempts_for_practice_subscription(uuid, text, text) TO service_role;

-- Fast-path answer saves that do not yet qualify or have already earned credit.
CREATE FUNCTION public.ucat_live_practice_day_candidate(p_actor_user_id uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT student.id
  FROM public.students student
  CROSS JOIN LATERAL (SELECT coalesce(nullif(student.timezone, ''), 'Australia/Adelaide') AS timezone) local
  WHERE student.user_id = p_actor_user_id
    AND public.ucat_live_practice_subscription_id(student.id) IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.student_ucat_practice_day_credits credit
      WHERE credit.student_id = student.id
        AND credit.credit_date = (now() AT TIME ZONE local.timezone)::date
        AND credit.forfeited_at IS NULL
    )
    AND public.count_submitted_attempts_today(student.id, local.timezone) >= (
      SELECT coalesce(config.min_questions_per_day, 20) FROM public.ucat_subscription_config config LIMIT 1
    );
$$;
REVOKE ALL ON FUNCTION public.ucat_live_practice_day_candidate(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ucat_live_practice_day_candidate(uuid) TO service_role;

-- A student with only session access still needs navigation to their partial
-- work. Supply an empty score summary only where the existing reader has none.
ALTER FUNCTION public.get_student_ucat_section_progress_summary(integer)
  RENAME TO get_student_ucat_section_progress_summary_before_partial;

CREATE FUNCTION public.get_student_ucat_section_progress_summary(p_section_number integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_summary jsonb := public.get_student_ucat_section_progress_summary_before_partial(p_section_number);
BEGIN
  IF v_summary IS NOT NULL THEN
    RETURN v_summary;
  END IF;

  RETURN (
    SELECT jsonb_build_object(
      'section', jsonb_build_object(
        'sectionId', section.id, 'sectionName', section.name, 'sectionNumber', section.section_number,
        'correctScore', 0, 'maxScore', 0, 'percentage', 0
      ),
      'categoryProgress', '[]'::jsonb
    )
    FROM public.ucat_sections section
    WHERE section.section_number = p_section_number
      AND EXISTS (
        SELECT 1 FROM public.vstudent_ucat_partial_session_attempts partial WHERE partial.section_id = section.id
      )
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_student_ucat_section_progress_summary_before_partial(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_student_ucat_section_progress_summary(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_ucat_section_progress_summary(integer) TO authenticated;

ALTER FUNCTION public.get_student_ucat_progress_summary()
  RENAME TO get_student_ucat_progress_summary_before_partial;

CREATE FUNCTION public.get_student_ucat_progress_summary()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH base AS (SELECT public.get_student_ucat_progress_summary_before_partial() AS summary),
  sections AS (
    SELECT section.value FROM base
    CROSS JOIN LATERAL jsonb_array_elements(base.summary->'sectionProgress') section
    UNION ALL
    SELECT jsonb_build_object(
      'sectionId', section.id, 'sectionName', section.name, 'sectionNumber', section.section_number,
      'correctScore', 0, 'maxScore', 0, 'percentage', 0
    )
    FROM public.ucat_sections section
    CROSS JOIN base
    WHERE EXISTS (
      SELECT 1 FROM public.vstudent_ucat_partial_session_attempts partial WHERE partial.section_id = section.id
    )
      AND NOT jsonb_path_exists(
        base.summary->'sectionProgress', '$[*] ? (@.sectionId == $id)',
        jsonb_build_object('id', section.id)
      )
  )
  SELECT base.summary || jsonb_build_object(
    'sectionProgress',
      coalesce((SELECT jsonb_agg(value ORDER BY (value->>'sectionNumber')::integer) FROM sections), '[]'::jsonb),
    'hasPartialSessionWork', EXISTS (SELECT 1 FROM public.vstudent_ucat_partial_session_attempts)
  )
  FROM base;
$$;
REVOKE ALL ON FUNCTION public.get_student_ucat_progress_summary_before_partial() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_student_ucat_progress_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_ucat_progress_summary() TO authenticated;
