begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(16);

select ok(not has_function_privilege('authenticated', 'public.reserve_admin_quick_reply(text,text)', 'EXECUTE'),
  'portal clients cannot reserve billable model calls via PostgREST');
select ok(not has_table_privilege('authenticated', 'public.admin_quick_reply_generations', 'SELECT'),
  'portal clients cannot read cached interpretations via PostgREST');

select ok((select relrowsecurity from pg_class where oid = 'public.admin_quick_reply_generations'::regclass),
  'the interpretation table also enforces row-level security');

select ok(not has_table_privilege('authenticated', 'public.admin_quick_reply_follow_through', 'SELECT'),
  'ordinary authenticated clients cannot read retained promises');

set local role service_role;
select is(reserve_admin_quick_reply(repeat('a', 64), repeat('b', 64))->>'status',
  'reserved', 'first request reserves one provider attempt');
select is(reserve_admin_quick_reply(repeat('a', 64), repeat('b', 64))->>'status',
  'pending', 'the same thread revision joins the in-flight request');
update public.admin_quick_reply_generations set outcome = '{"reply":"test"}', finished_at = now()
  where input_hash = repeat('a', 64);
select is(reserve_admin_quick_reply(repeat('a', 64), repeat('b', 64))->'outcome'->>'reply',
  'test', 'the same revision reuses the completed generation');

do $fill$
begin
  for entry in 1..11 loop
    perform reserve_admin_quick_reply(lpad(entry::text, 64, '0'), repeat('b', 64));
  end loop;
end;
$fill$;
select is(reserve_admin_quick_reply(repeat('c', 64), repeat('b', 64))->>'status',
  'limited', 'a thread cannot reserve more than 12 calls in an hour');

insert into public.admin_quick_reply_follow_through
  (scope_hash, source_id, source_at, student_id, session_id, kind)
values (repeat('b', 64), 'fixture-promise', now(), gen_random_uuid(), gen_random_uuid(), 'replacement');
select is((select source_id from public.admin_quick_reply_follow_through where scope_hash = repeat('b', 64)),
  'fixture-promise', 'promise evidence is retained independently of the generation attempt');

insert into public.admin_quick_reply_follow_through
  (scope_hash, source_id, source_at, student_id, session_id, kind)
values (repeat('b', 64), 'second-fixture-promise', now(), gen_random_uuid(), gen_random_uuid(), 'replacement');
select is((select count(*)::integer from public.admin_quick_reply_follow_through where scope_hash = repeat('b', 64) and closed_at is null),
  2, 'separate unresolved promises can coexist in the same thread');

select ok(not has_function_privilege('authenticated', 'public.record_admin_reply_promise(jsonb)', 'EXECUTE'),
  'ordinary authenticated clients cannot record or supersede a promise');
do $promises$
declare
  student_id uuid := gen_random_uuid();
  first_session uuid := gen_random_uuid();
  second_session uuid := gen_random_uuid();
  base jsonb := jsonb_build_object('scope_hash', repeat('d', 64), 'kind', 'replacement', 'student_id', student_id);
begin
  perform record_admin_reply_promise(base || jsonb_build_object(
    'session_id', first_session, 'source_id', 'shared-source', 'source_at', now() - interval '2 days',
    'promised_at', now() + interval '1 day'));
  perform record_admin_reply_promise(base || jsonb_build_object(
    'session_id', second_session, 'source_id', 'shared-source', 'source_at', now() - interval '2 days',
    'promised_at', now() + interval '1 day'));
  perform record_admin_reply_promise(base || jsonb_build_object(
    'session_id', first_session, 'source_id', 'correction', 'source_at', now() - interval '1 day',
    'promised_at', now() + interval '2 days'));
  perform record_admin_reply_promise(base || jsonb_build_object(
    'session_id', first_session, 'source_id', 'stale-message', 'source_at', now() - interval '3 days',
    'promised_at', now() + interval '3 days'));
end;
$promises$;
select is((select count(*)::integer from public.admin_quick_reply_follow_through
  where scope_hash = repeat('d', 64) and source_id = 'shared-source'), 2,
  'one outbound message can retain two session commitments');
select is((select count(*)::integer from public.admin_quick_reply_follow_through
  where scope_hash = repeat('d', 64) and closed_at is null), 2,
  'a correction supersedes only its own session and a stale message adds no new commitment');
select ok((select closed_at is null from public.admin_quick_reply_follow_through
  where scope_hash = repeat('d', 64) and source_id = 'correction'),
  'the corrected promise is the active commitment');

do $date_only$
declare
  student_id uuid := gen_random_uuid();
  session_id uuid := gen_random_uuid();
  base jsonb := jsonb_build_object('scope_hash', repeat('e', 64), 'kind', 'replacement',
    'student_id', student_id, 'session_id', session_id);
begin
  perform record_admin_reply_promise(base || jsonb_build_object(
    'source_id', 'initial-time', 'source_at', now() - interval '2 days', 'promised_at', now() + interval '1 day'));
  perform record_admin_reply_promise(base || jsonb_build_object(
    'source_id', 'date-only', 'source_at', now() - interval '1 day', 'promised_day', current_date + 5));
  update public.admin_quick_reply_follow_through set closed_at = now()
    where scope_hash = repeat('e', 64) and source_id = 'date-only';
  perform record_admin_reply_promise(base || jsonb_build_object(
    'source_id', 'stale-unseen', 'source_at', now() - interval '36 hours', 'promised_at', now() + interval '4 days'));
end;
$date_only$;
select ok((select promised_at is null and promised_day = current_date + 5
  from public.admin_quick_reply_follow_through where scope_hash = repeat('e', 64) and source_id = 'date-only'),
  'date-only corrections remove the superseded exact time');
select is((select count(*)::integer from public.admin_quick_reply_follow_through
  where scope_hash = repeat('e', 64) and closed_at is null), 0,
  'stale evidence cannot reopen a fulfilled correction');

reset role;
select * from finish();
rollback;
