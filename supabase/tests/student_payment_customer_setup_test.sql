BEGIN;
SELECT plan(15);

INSERT INTO public.students (id, first_name, last_name, status)
VALUES ('a2700000-0000-4000-8000-000000000001', 'Payment', 'Fixture', 'ACTIVE');

SELECT ok(NOT has_function_privilege('anon',
  'public.service_prepare_student_payment_customer(uuid,text,text)', 'EXECUTE'),
  'anonymous users cannot reserve a Customer');
SELECT ok(NOT has_function_privilege('authenticated',
  'public.service_complete_student_payment_customer(uuid,uuid,text)', 'EXECUTE'),
  'signed-in users cannot publish a Customer mapping');
SELECT ok(
  (SELECT relrowsecurity FROM pg_class
    WHERE oid = 'public.student_payment_customer_setups'::regclass)
  AND NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'student_payment_customer_setups'
  ),
  'RLS denies interactive roles access to pending Customer details');

SELECT is((SELECT reservation_id FROM public.service_prepare_student_payment_customer(
  'a2700000-0000-4000-8000-000000000000', NULL, 'Unknown')), NULL::uuid,
  'missing student has no reservation');

CREATE TEMP TABLE setup AS SELECT * FROM public.service_prepare_student_payment_customer(
  'a2700000-0000-4000-8000-000000000001', 'first@example.test', 'First caller');

SELECT isnt((SELECT reservation_id FROM setup), NULL::uuid, 'first caller receives a reservation');
SELECT results_eq(
  $$ SELECT * FROM public.service_prepare_student_payment_customer(
    'a2700000-0000-4000-8000-000000000001', 'other@example.test', 'Second caller') $$,
  $$ SELECT * FROM setup $$,
  'both callers receive identical Stripe create parameters and key');
SELECT is(public.service_complete_student_payment_customer(
  'a2700000-0000-4000-8000-000000000001', gen_random_uuid(), 'cus_mismatched'), NULL::text,
  'an unrelated reservation cannot set a billing mapping');
SELECT is(public.service_complete_student_payment_customer(
  'a2700000-0000-4000-8000-000000000001', (SELECT reservation_id FROM setup), 'cus_first'), 'cus_first',
  'the matching reservation publishes the mapping');
SELECT is(public.service_complete_student_payment_customer(
  'a2700000-0000-4000-8000-000000000001', (SELECT reservation_id FROM setup), 'cus_mismatched'), 'cus_first',
  'a later completion observes the existing mapping');
SELECT is((SELECT stripe_customer_id FROM public.students_billing
  WHERE student_id = 'a2700000-0000-4000-8000-000000000001'), 'cus_first',
  'the billing table keeps the first mapping');
SELECT is((SELECT count(*) FROM public.student_payment_customer_setups
  WHERE student_id = 'a2700000-0000-4000-8000-000000000001'), 0::bigint,
  'the pending contact details are removed after completion');
SELECT is((SELECT stripe_customer_id FROM public.service_prepare_student_payment_customer(
  'a2700000-0000-4000-8000-000000000001', NULL, 'Later caller')), 'cus_first',
  'further setup uses the mapped Customer');

DELETE FROM public.students_billing WHERE student_id = 'a2700000-0000-4000-8000-000000000001';
SELECT is(public.service_complete_student_payment_customer(
  'a2700000-0000-4000-8000-000000000001', (SELECT reservation_id FROM setup), 'cus_first'), NULL::text,
  'a delayed completion cannot recreate an unlinked mapping');
SELECT isnt((SELECT reservation_id FROM public.service_prepare_student_payment_customer(
  'a2700000-0000-4000-8000-000000000001', NULL, 'After unlink')), (SELECT reservation_id FROM setup),
  'setup after unlink starts a new Customer operation');
SELECT is((SELECT customer_email FROM public.service_prepare_student_payment_customer(
  'a2700000-0000-4000-8000-000000000001', 'other@example.test', 'Retry after unlink')), NULL::text,
  'a reservation with no email keeps the original null value on retry');

SELECT * FROM finish();
ROLLBACK;
