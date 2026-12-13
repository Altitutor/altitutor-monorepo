BEGIN;

SELECT plan(20);

INSERT INTO public.students_billing (student_id, stripe_customer_id)
VALUES ('10000000-0000-0000-0000-000000000001', 'cus_dev469_dashboard')
ON CONFLICT (student_id) DO UPDATE SET stripe_customer_id = excluded.stripe_customer_id;

CREATE FUNCTION pg_temp.observe_invoice(p_status text, p_customer text DEFAULT 'cus_dev469_dashboard')
RETURNS text LANGUAGE sql AS $$
  SELECT public.sync_stripe_dashboard_invoice(
    p_customer,
    jsonb_build_object(
      'stripe_invoice_id', 'in_dev469_dashboard',
      'status', p_status,
      'amount_due_cents', 16000,
      'amount_paid_cents', CASE WHEN p_status = 'paid' THEN 16000 ELSE 0 END,
      'currency', 'aud',
      'finalized_at', '2026-11-24T16:30:00Z',
      'paid_at', CASE WHEN p_status = 'paid' THEN '2026-11-25T01:00:00Z' END,
      'stripe_due_at', '2026-12-24T16:30:00Z',
      'total_cents', 15000,
      'collection_method', 'send_invoice'
    ),
    '[{"stripe_invoice_item_id":"il_dev469_course","amount_cents":16000,"description":"Interview course"}]'::jsonb
  );
$$;

SELECT is(pg_temp.observe_invoice('open', 'cus_dev469_unmapped'), 'unmapped_customer',
  'unmapped Stripe customer requires review');
SELECT is((SELECT review_reason FROM public.stripe_dashboard_invoice_ownership WHERE stripe_invoice_id = 'in_dev469_dashboard'),
  'unmapped_customer', 'the unmapped invoice is persisted for staff review');
SELECT is(pg_temp.observe_invoice('open'), 'synced', 'finalized invoice imports for the linked student');
SELECT is(pg_temp.observe_invoice('paid'), 'synced', 'subsequent paid observation updates its state');
SELECT is(pg_temp.observe_invoice('open'), 'stale_status', 'stale event cannot reopen a paid invoice');
SELECT is((SELECT count(*)::integer FROM public.invoices WHERE stripe_invoice_id = 'in_dev469_dashboard'), 1,
  'one invoice is visible across repeated observations');
SELECT is(
  (SELECT invoice_date FROM public.invoices WHERE stripe_invoice_id = 'in_dev469_dashboard'),
  DATE '2026-11-25', 'invoice uses the Adelaide calendar date');
SELECT ok(
  EXISTS(SELECT 1 FROM public.invoice_items WHERE stripe_invoice_item_id = 'il_dev469_course' AND sessions_students_id IS NULL),
  'dashboard line is persisted without claiming a Student Session');
SELECT is(
  (SELECT count(*)::integer FROM public.domain_events WHERE subject_id =
    (SELECT id FROM public.invoices WHERE stripe_invoice_id = 'in_dev469_dashboard')), 0,
  'import does not replay billing automations for externally issued invoices');
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.sync_stripe_dashboard_invoice(text,jsonb,jsonb)', 'execute'),
  'portal users cannot import invoices');

SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT stripe_due_on FROM public.vstudent_invoices WHERE stripe_invoice_id = 'in_dev469_dashboard'),
  DATE '2026-12-25', 'student sees the Stripe due date in Adelaide');
SELECT is((SELECT total_cents FROM public.vstudent_invoices WHERE stripe_invoice_id = 'in_dev469_dashboard'),
  15000, 'student sees the provider total with invoice-wide discounts');
UPDATE public.students_billing SET stripe_customer_id = 'cus_dev469_remapped'
WHERE student_id = '10000000-0000-0000-0000-000000000001';
SELECT is((SELECT count(*)::integer FROM public.vstudent_invoices WHERE stripe_invoice_id = 'in_dev469_dashboard'),
  0, 'student visibility ends immediately when the verified mapping is removed');

SELECT ok(public.link_student_historical_stripe_customer(
  '10000000-0000-0000-0000-000000000001', 'cus_dev469_dashboard', '00000000-0000-0000-0000-000000000001'
), 'staff can verify the old customer as a historical identity');
SELECT is((SELECT stripe_customer_id FROM public.students_billing
  WHERE student_id = '10000000-0000-0000-0000-000000000001'), 'cus_dev469_remapped',
  'historical ownership leaves the primary Stripe customer intact');

SELECT throws_ok($$INSERT INTO public.student_billing_customer_history (stripe_customer_id, student_id, billing_snapshot)
  VALUES ('cus_dev469_remapped', '10000000-0000-0000-0000-000000000002', '{}')$$,
  '23505', 'This Stripe customer already belongs to another student', 'a primary owner cannot overlap another historical owner');
SELECT throws_ok($$INSERT INTO public.students_billing (stripe_customer_id, student_id)
  VALUES ('cus_dev469_dashboard', '10000000-0000-0000-0000-000000000002')$$,
  '23505', 'This Stripe customer already belongs to another student', 'a historical owner cannot overlap another primary owner');
SELECT is((SELECT count(*)::integer FROM public.vstudent_invoices WHERE stripe_invoice_id = 'in_dev469_dashboard'),
  1, 'a verified historical link restores student visibility without changing the invoice');

-- Simulate a legacy overlap created before the ownership triggers existed.
ALTER TABLE public.student_billing_customer_history DISABLE TRIGGER stripe_billing_history_owner;
ALTER TABLE public.students_billing DISABLE TRIGGER stripe_billing_primary_owner;
UPDATE public.student_billing_customer_history SET student_id = '10000000-0000-0000-0000-000000000002'
WHERE stripe_customer_id = 'cus_dev469_dashboard';
UPDATE public.students_billing SET stripe_customer_id = 'cus_dev469_dashboard'
WHERE student_id = '10000000-0000-0000-0000-000000000001';
ALTER TABLE public.student_billing_customer_history ENABLE TRIGGER stripe_billing_history_owner;
ALTER TABLE public.students_billing ENABLE TRIGGER stripe_billing_primary_owner;
SELECT is((SELECT count(*)::integer FROM public.vstudent_invoices WHERE stripe_invoice_id = 'in_dev469_dashboard'),
  0, 'older conflicting ownership is hidden even when the old student owns the primary mapping');
SELECT is(pg_temp.observe_invoice('paid'), 'conflicting_student',
  'a historical overlap enters staff review');

SELECT * FROM finish();
ROLLBACK;
