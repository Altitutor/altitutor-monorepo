-- Take the Practice parent lock before touching its answers. Snapshot/timing
-- sync, discard and expiry already serialize on this row.
create function public.persist_ucat_practice_answers(
  p_student_id uuid,
  p_session_id uuid,
  p_attempts jsonb,
  p_score_points numeric default null,
  p_total_points numeric default null,
  p_expected_stem_delivery_revision bigint default null,
  p_single_save boolean default false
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
  v_input jsonb;
  v_answer_assignment text := '';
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

  if (p_score_points is null) <> (p_total_points is null)
    or (p_score_points is null) <> (p_expected_stem_delivery_revision is null)
    or (p_single_save and p_score_points is not null) then
    raise exception 'invalid_practice_answer_write';
  end if;
  if p_expected_stem_delivery_revision is not null
    and p_expected_stem_delivery_revision <> v_session.stem_delivery_revision then
    return query select 'snapshot_changed'::text, null::numeric, null::numeric, null::integer, null::uuid;
    return;
  end if;

  if p_single_save then
    if jsonb_typeof(p_attempts) is distinct from 'array' or jsonb_array_length(p_attempts) <> 1 then
      raise exception 'single_practice_save_requires_one_answer';
    end if;
    v_input := p_attempts -> 0;
    -- A direct update preserves historical option saves. Name the answer
    -- column only when supplied, so metadata-only writes skip its validator.
    if (v_input ->> 'has_answer_snapshot')::boolean then
      v_answer_assignment := $query$answer_snapshot = nullif($1 -> 'answer_snapshot', 'null'::jsonb),$query$;
    end if;
    execute $query$update public.student_question_attempts attempt set $query$
      || v_answer_assignment || $query$
        is_flagged = case when ($1 ->> 'has_is_flagged')::boolean
          then ($1 ->> 'is_flagged')::boolean else attempt.is_flagged end,
        is_submitted = attempt.is_submitted or coalesce(($1 ->> 'is_submitted')::boolean, false),
        was_timed = case when ($1 ->> 'has_was_timed')::boolean
          then ($1 ->> 'was_timed')::boolean else attempt.was_timed end,
        mode = coalesce(nullif($1 ->> 'mode', ''), attempt.mode)
      where attempt.student_id = $2 and attempt.student_practice_session_id = $3
        and attempt.question_id = ($1 ->> 'question_id')::uuid
      returning attempt.id$query$
      into v_attempt_id using v_input, p_student_id, p_session_id;
    if v_attempt_id is not null then
      return query select 'saved'::text, null::numeric, null::numeric, null::integer, v_attempt_id;
      return;
    end if;
  end if;

  v_attempt_count := public.upsert_ucat_question_attempt_batch(
    p_student_id, null, p_session_id, p_attempts
  );

  if p_score_points is null then
    if p_single_save then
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
      -- Invalidate any stem delivery that read the active session before Finish.
      stem_delivery_revision = v_session.stem_delivery_revision + 1,
      prefetched_stem_snapshot = null,
      engine_snapshot = null,
      current_segment_ends_at = null
  where session.id = p_session_id and session.student_id = p_student_id
  returning session.* into strict v_session;

  return query select 'completed'::text, v_session.score_points::numeric,
    v_session.total_points::numeric, v_session.question_count, null::uuid;
end;
$$;

revoke all on function public.persist_ucat_practice_answers(uuid, uuid, jsonb, numeric, numeric, bigint, boolean)
  from public, anon, authenticated;
grant execute on function public.persist_ucat_practice_answers(uuid, uuid, jsonb, numeric, numeric, bigint, boolean)
  to service_role;
