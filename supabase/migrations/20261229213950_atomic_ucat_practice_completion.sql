-- Take the Practice parent lock before touching its answers. Snapshot/timing
-- sync, discard and expiry already serialize on this row.
create function public.persist_ucat_practice_answers(
  p_student_id uuid,
  p_session_id uuid,
  p_attempts jsonb,
  p_score_points numeric default null,
  p_total_points numeric default null
)
returns table (
  outcome text,
  score_points numeric,
  total_points numeric,
  question_count integer,
  question_attempt_id uuid
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_session public.student_practice_sessions%rowtype;
  v_attempt_count integer;
  v_attempt_id uuid;
begin
  select session.* into v_session
  from public.student_practice_sessions session
  where session.id = p_session_id and session.student_id = p_student_id
  for no key update;

  if not found then
    return query select 'missing'::text, null::numeric, null::numeric, null::integer, null::uuid;
    return;
  end if;
  if v_session.completed_at is not null then
    return query select 'already_completed'::text, v_session.score_points::numeric,
      v_session.total_points::numeric, v_session.question_count, null::uuid;
    return;
  end if;
  if v_session.discarded_at is not null or v_session.expired_at is not null then
    return query select 'ended'::text, null::numeric, null::numeric, null::integer, null::uuid;
    return;
  end if;

  if (p_score_points is null) <> (p_total_points is null) then
    raise exception 'practice_completion_requires_score_and_total';
  end if;

  v_attempt_count := public.upsert_ucat_question_attempt_batch(
    p_student_id, null, p_session_id, p_attempts
  );

  if p_score_points is null then
    if v_attempt_count = 1 then
      select attempt.id into strict v_attempt_id
      from public.student_question_attempts attempt
      where attempt.student_id = p_student_id
        and attempt.student_practice_session_id = p_session_id
        and attempt.question_id = (p_attempts -> 0 ->> 'question_id')::uuid;
    end if;
    return query select 'saved'::text, null::numeric, null::numeric, null::integer, v_attempt_id;
    return;
  end if;

  update public.student_practice_sessions session
  set completed_at = clock_timestamp(),
      score_points = p_score_points,
      total_points = p_total_points,
      question_count = v_attempt_count,
      prefetched_stem_snapshot = null,
      engine_snapshot = null,
      current_segment_ends_at = null
  where session.id = p_session_id and session.student_id = p_student_id
  returning session.* into strict v_session;

  return query select 'completed'::text, v_session.score_points::numeric,
    v_session.total_points::numeric, v_session.question_count, null::uuid;
end;
$$;

revoke all on function public.persist_ucat_practice_answers(uuid, uuid, jsonb, numeric, numeric)
  from public, anon, authenticated;
grant execute on function public.persist_ucat_practice_answers(uuid, uuid, jsonb, numeric, numeric)
  to service_role;
