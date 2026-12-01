BEGIN;

SELECT plan(11);

SELECT set_config('app.class_schedule_apply', 'true', true);
INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status, billing_type)
SELECT 'fa469000-0000-4000-8000-000000000001', class_id, subject_id, type,
  now() + interval '10 days', now() + interval '10 days 1 hour', 'ACTIVE', billing_type
FROM public.sessions
WHERE subject_id IS NOT NULL AND billing_type IS NOT NULL AND type <> 'TRIAL_SESSION'
LIMIT 1;
SELECT set_config('app.class_schedule_apply', 'false', true);

INSERT INTO public.sessions_students (id, session_id, student_id, planned_absence, is_credited, is_rescheduled, was_trial)
VALUES ('fb469000-0000-4000-8000-000000000001', 'fa469000-0000-4000-8000-000000000001',
  '10000000-0000-0000-0000-000000000001', false, false, false, false);
INSERT INTO public.students_billing (student_id, stripe_customer_id)
VALUES ('10000000-0000-0000-0000-000000000001', 'cus_dev469_manual')
ON CONFLICT (student_id) DO UPDATE SET stripe_customer_id = excluded.stripe_customer_id;

CREATE FUNCTION pg_temp.begin_invoice(p_request jsonb DEFAULT '{"lines":[{},{}]}'::jsonb)
RETURNS public.manual_invoice_operations LANGUAGE sql AS $$
  SELECT public.begin_manual_invoice(
    'fc469000-0000-4000-8000-000000000001', '10000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000001', 'cus_dev469_manual', p_request,
    ARRAY['fb469000-0000-4000-8000-000000000001']::uuid[]
  );
$$;

SELECT ok(EXISTS (
  SELECT 1 FROM public.get_manual_invoice_sessions('10000000-0000-0000-0000-000000000001')
  WHERE sessions_students_id = 'fb469000-0000-4000-8000-000000000001'
), 'staff can pick an eligible future Student Session before either issuer reserves it');

SELECT is((pg_temp.begin_invoice()).id, 'fc469000-0000-4000-8000-000000000001'::uuid,
  'manual issue reserves the Student Session');
SELECT is((pg_temp.begin_invoice()).id, 'fc469000-0000-4000-8000-000000000001'::uuid,
  'replaying the same manual issue preserves its reservation');
SELECT throws_ok($$SELECT pg_temp.begin_invoice('{"lines":[{}]}')$$, 'P0001',
  'Invoice request changed; use a new draft', 'an issue ID cannot change to a different invoice');
SELECT is(public.reserve_invoice_sessions(
  'fd469000-0000-4000-8000-000000000001', '10000000-0000-0000-0000-000000000001',
  ARRAY['fb469000-0000-4000-8000-000000000001']::uuid[], 'session_runner'
), false, 'runner cannot start Stripe issuance while a manual operation holds the session');

UPDATE public.manual_invoice_operations SET stripe_invoice_id = 'in_dev469_manual'
WHERE id = 'fc469000-0000-4000-8000-000000000001';

SELECT ok(public.complete_manual_invoice(
  'fc469000-0000-4000-8000-000000000001',
  '{"stripe_invoice_id":"in_dev469_manual","status":"open","amount_due_cents":10001,"amount_paid_cents":0,"currency":"aud","finalized_at":"2026-12-01T01:00:00Z","collection_method":"send_invoice"}',
  '[{"stripe_invoice_item_id":"il_dev469_override","amount_cents":7501,"description":"Overridden session","sessions_students_id":"fb469000-0000-4000-8000-000000000001"},{"stripe_invoice_item_id":"il_dev469_fee","amount_cents":2500,"description":"Materials"}]'
) IS NOT NULL, 'finalization persists linked override and custom line together');
SELECT is((SELECT amount_cents FROM public.invoice_items WHERE stripe_invoice_item_id = 'il_dev469_override'),
  7501, 'confirmed override is the billed session amount');
SELECT ok((SELECT sessions_students_id IS NULL FROM public.invoice_items WHERE stripe_invoice_item_id = 'il_dev469_fee'),
  'custom line does not consume a Student Session');
SELECT ok(NOT EXISTS (
  SELECT 1 FROM public.invoice_session_reservations WHERE operation_id = 'fc469000-0000-4000-8000-000000000001'
), 'published invoice atomically replaces its reservation');
SELECT ok(EXISTS (
  SELECT 1 FROM public.get_invoiced_sessions_students_ids(ARRAY['fb469000-0000-4000-8000-000000000001']::uuid[])
), 'runner sees a manual invoice as already billed');
SELECT ok(NOT has_function_privilege('authenticated', 'public.begin_manual_invoice(uuid,uuid,uuid,text,jsonb,uuid[])', 'execute'),
  'portal users cannot reserve or issue invoices');

SELECT * FROM finish();
ROLLBACK;
