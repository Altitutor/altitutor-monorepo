BEGIN;
SELECT plan(19);

INSERT INTO auth.users (id) VALUES
  ('fd469000-0000-4000-8000-000000000011'),
  ('fd469000-0000-4000-8000-000000000012');

INSERT INTO public.students (id, user_id, first_name, last_name, status) VALUES
  ('fd469000-0000-4000-8000-000000000001', 'fd469000-0000-4000-8000-000000000011', 'Invoice', 'One', 'ACTIVE'),
  ('fd469000-0000-4000-8000-000000000002', 'fd469000-0000-4000-8000-000000000012', 'Invoice', 'Two', 'ACTIVE');

INSERT INTO public.subjects (name)
SELECT 'UCAT' WHERE public.get_ucat_subject_id() IS NULL;

INSERT INTO public.student_subscriptions (
  id, student_id, subject_id, stripe_subscription_id, status, plan_tier, billing_interval
) VALUES
  ('fd469000-0000-4000-8000-000000000021', 'fd469000-0000-4000-8000-000000000001',
    public.get_ucat_subject_id(), 'sub_dev469_read_one', 'active', 'unlimited', 'month'),
  ('fd469000-0000-4000-8000-000000000022', 'fd469000-0000-4000-8000-000000000002',
    public.get_ucat_subject_id(), 'sub_dev469_read_two', 'active', 'unlimited', 'month');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"fd469000-0000-4000-8000-000000000011"}';

SELECT results_eq(
  $$SELECT id FROM public.vstudent_subscriptions WHERE subject_id = public.get_ucat_subject_id()$$,
  ARRAY['fd469000-0000-4000-8000-000000000021'::uuid],
  'UCAT billing reads only the signed-in student subscription');
SELECT is_empty(
  $$SELECT * FROM public.vstudent_invoices WHERE billing_source = 'subscription'
    AND student_subscription_id = 'fd469000-0000-4000-8000-000000000021'$$,
  'UCAT billing reads empty invoice history for an active subscription');
SELECT is_empty(
  $$SELECT * FROM public.vstudent_invoice_items$$,
  'the item view can also read empty history');
SELECT throws_ok(
  $$SELECT * FROM public.vinternal_student_billing_customers$$,
  '42501', 'permission denied for view vinternal_student_billing_customers',
  'student cannot query the billing customer mapping');
SELECT throws_ok(
  $$SELECT * FROM public.vinternal_stripe_invoice_owners$$,
  '42501', 'permission denied for view vinternal_stripe_invoice_owners',
  'student cannot query the verified invoice owner mapping');
RESET ROLE;

INSERT INTO public.students_billing (student_id, stripe_customer_id) VALUES
  ('fd469000-0000-4000-8000-000000000001', 'cus_dev469_read_one'),
  ('fd469000-0000-4000-8000-000000000002', 'cus_dev469_read_two');

INSERT INTO public.student_billing_customer_history (stripe_customer_id, student_id, billing_snapshot)
VALUES ('cus_dev469_read_historical', 'fd469000-0000-4000-8000-000000000001', '{}');

-- Seed both valid history and previously persisted imports that now require review.
INSERT INTO public.invoices (
  id, student_id, stripe_invoice_id, invoice_date, amount_due_cents, billing_source,
  student_subscription_id, deleted_at
)
SELECT ('fd469000-0000-4000-8000-0000000000' || fixture.number)::uuid,
  ('fd469000-0000-4000-8000-00000000000' || fixture.student)::uuid,
  'in_dev469_read_' || fixture.number, '2026-12-01'::date + fixture.number, 1600,
  CASE WHEN fixture.subscription IS NULL THEN 'stripe_dashboard' ELSE 'subscription' END::public.invoice_billing_source,
  ('fd469000-0000-4000-8000-0000000000' || fixture.subscription)::uuid,
  CASE WHEN fixture.number = 38 THEN now() END
FROM (VALUES (31, 1, 21), (32, 2, 22), (33, 1, NULL), (34, 2, NULL),
             (35, 1, NULL), (36, 1, NULL), (37, 1, NULL), (38, 1, NULL),
             (39, 1, NULL), (40, 1, NULL)) AS fixture(number, student, subscription);

INSERT INTO public.invoice_items (invoice_id, student_id, stripe_invoice_item_id, amount_cents, description)
SELECT id, student_id, stripe_invoice_id || '_line', 1600, stripe_invoice_id
FROM public.invoices WHERE id BETWEEN 'fd469000-0000-4000-8000-000000000031'
                                  AND 'fd469000-0000-4000-8000-000000000040';

INSERT INTO public.invoice_items (
  invoice_id, student_id, stripe_invoice_item_id, amount_cents, description, deleted_at
) VALUES ('fd469000-0000-4000-8000-000000000031', 'fd469000-0000-4000-8000-000000000001',
  'il_dev469_deleted', 900, 'Deleted line', now());

INSERT INTO public.stripe_dashboard_invoice_ownership (stripe_invoice_id, stripe_customer_id, review_reason) VALUES
  ('in_dev469_read_33', 'cus_dev469_read_one', NULL),
  ('in_dev469_read_34', 'cus_dev469_read_two', NULL),
  ('in_dev469_read_35', 'cus_dev469_read_two', NULL),
  ('in_dev469_read_36', 'cus_dev469_read_one', 'conflicting_student'),
  ('in_dev469_read_37', 'cus_dev469_read_unmapped', NULL),
  ('in_dev469_read_38', 'cus_dev469_read_one', NULL),
  ('in_dev469_read_40', 'cus_dev469_read_historical', NULL);

SET LOCAL ROLE authenticated;
SELECT results_eq(
  $$SELECT stripe_invoice_id FROM public.vstudent_invoices WHERE billing_source = 'subscription'
    AND student_subscription_id IN ('fd469000-0000-4000-8000-000000000021', 'fd469000-0000-4000-8000-000000000022')$$,
  ARRAY['in_dev469_read_31'::text],
  'UCAT billing returns only the owned subscription invoice');
SELECT results_eq(
  $$SELECT description FROM public.vstudent_invoice_items
    WHERE invoice_id IN ('fd469000-0000-4000-8000-000000000031', 'fd469000-0000-4000-8000-000000000032')$$,
  ARRAY['in_dev469_read_31'::text],
  'UCAT billing returns only the live item for the owned invoice');
SELECT is((SELECT item_count FROM public.vstudent_invoices WHERE stripe_invoice_id = 'in_dev469_read_31'),
  1::bigint, 'the invoice summary excludes deleted lines');
SELECT results_eq(
  $$SELECT stripe_invoice_id FROM public.vstudent_invoices
    WHERE billing_source = 'stripe_dashboard' ORDER BY stripe_invoice_id$$,
  ARRAY['in_dev469_read_33', 'in_dev469_read_40']::text[],
  'ordinary invoice history shows verified primary and historical imports only');
SELECT results_eq(
  $$SELECT description FROM public.vstudent_invoice_items ORDER BY description$$,
  ARRAY['in_dev469_read_31', 'in_dev469_read_33', 'in_dev469_read_40']::text[],
  'item history applies the same import ownership and deletion checks');
SELECT is_empty(
  $$SELECT * FROM public.stripe_dashboard_invoice_ownership$$,
  'the ownership review rows remain hidden after imports exist');

SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"fd469000-0000-4000-8000-000000000012"}';
SELECT results_eq(
  $$SELECT stripe_invoice_id FROM public.vstudent_invoices ORDER BY stripe_invoice_id$$,
  ARRAY['in_dev469_read_32', 'in_dev469_read_34']::text[],
  'the other student sees only their subscription and verified import');
SELECT results_eq(
  $$SELECT description FROM public.vstudent_invoice_items ORDER BY description$$,
  ARRAY['in_dev469_read_32', 'in_dev469_read_34']::text[],
  'the other student sees only their own items');
RESET ROLE;

DELETE FROM public.students_billing WHERE stripe_customer_id = 'cus_dev469_read_one';
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"fd469000-0000-4000-8000-000000000011"}';
SELECT results_eq(
  $$SELECT stripe_invoice_id FROM public.vstudent_invoices ORDER BY stripe_invoice_id$$,
  ARRAY['in_dev469_read_31', 'in_dev469_read_40']::text[],
  'revoking the primary mapping hides its invoice and preserves the historical import');
SELECT results_eq(
  $$SELECT description FROM public.vstudent_invoice_items ORDER BY description$$,
  ARRAY['in_dev469_read_31', 'in_dev469_read_40']::text[],
  'revoking the primary mapping also hides its items');
RESET ROLE;

SELECT ok(NOT has_any_column_privilege('authenticated', 'public.vinternal_student_billing_customers', 'SELECT')
       AND NOT has_any_column_privilege('authenticated', 'public.vinternal_stripe_invoice_owners', 'SELECT'),
  'authenticated callers have no mapping column grants');
SELECT ok(NOT has_table_privilege('anon', 'public.vinternal_student_billing_customers', 'SELECT')
       AND NOT has_table_privilege('anon', 'public.vinternal_stripe_invoice_owners', 'SELECT'),
  'anonymous callers have no mapping access');
SELECT ok(has_table_privilege('service_role', 'public.vinternal_student_billing_customers', 'SELECT')
       AND has_table_privilege('service_role', 'public.vinternal_stripe_invoice_owners', 'SELECT'),
  'the service role retains both mapping grants');
SELECT ok(NOT has_schema_privilege('authenticated', 'private', 'USAGE'),
  'the student does not gain access to the private schema');

SELECT * FROM finish();
ROLLBACK;
