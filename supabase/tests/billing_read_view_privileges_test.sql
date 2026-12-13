BEGIN;

SELECT plan(68);

WITH read_views(view_name) AS (
  VALUES
    ('public.vstudent_billing'),
    ('public.vstudent_subscriptions'),
    ('public.vstudent_ucat_referral_access_gifts'),
    ('public.vstudent_ucat_referral_bill_rewards'),
    ('public.vstudent_ucat_referral_codes'),
    ('public.vstudent_ucat_referrals'),
    ('public.vtutor_pay_tiers'),
    ('public.vtutor_pay_tier_requirements'),
    ('public.vtutor_staff_tier_promotions')
), client_roles(role_name) AS (
  VALUES ('anon'), ('authenticated')
), write_privileges(privilege) AS (
  VALUES ('INSERT'), ('UPDATE'), ('DELETE')
)
SELECT ok(
  NOT has_table_privilege(role_name, view_name, privilege)
    AND NOT CASE WHEN privilege IN ('INSERT', 'UPDATE')
      THEN has_any_column_privilege(role_name, view_name, privilege)
      ELSE false
    END,
  format('%s has no %s privilege on %s', role_name, privilege, view_name)
)
FROM read_views CROSS JOIN client_roles CROSS JOIN write_privileges
UNION ALL
SELECT ok(
  has_table_privilege('authenticated', view_name, 'SELECT'),
  format('authenticated retains SELECT on %s', view_name)
)
FROM read_views;

-- Use the same base-table writes and referral RPC as the server workflows.
SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO public.students_billing (student_id, stripe_customer_id)
VALUES ('10000000-0000-0000-0000-000000000001', 'cus_dev443_fixture');

INSERT INTO public.student_payment_methods (
  student_id, stripe_payment_method_id, is_default, card_brand,
  card_last4, card_exp_month, card_exp_year
)
VALUES (
  '10000000-0000-0000-0000-000000000001', 'pm_dev443_fixture', true,
  'visa', '4242', 1, 2030
);

INSERT INTO public.student_subscriptions (
  student_id, subject_id, stripe_subscription_id, status, plan_tier, billing_interval
)
VALUES (
  '10000000-0000-0000-0000-000000000001', public.get_ucat_subject_id(),
  'sub_dev443_fixture', 'active', 'unlimited', 'month'
);

INSERT INTO public.ucat_referral_codes (id, student_id, code)
VALUES ('fa443000-0000-4000-8000-000000000001', '10000000-0000-0000-0000-000000000002', 'DEV443TEST');

INSERT INTO public.ucat_referrals (
  id, referral_code_id, referrer_student_id, referred_student_id, gift_status, gift_expires_at
)
VALUES (
  'fa443000-0000-4000-8000-000000000002', 'fa443000-0000-4000-8000-000000000001',
  '10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001',
  'pending', now() + interval '1 day'
);

SELECT ok(
  public.reject_ucat_referral_gift(
    'fa443000-0000-4000-8000-000000000002', '10000000-0000-0000-0000-000000000001'
  ),
  'the service route can decline the pending referral gift'
);
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"10000000-0000-0000-0000-000000000001"}', true);
SELECT is(
  (SELECT default_payment_method ->> 'stripe_payment_method_id' FROM public.vstudent_billing),
  'pm_dev443_fixture',
  'the Student can read the payment method saved by the service'
);
SELECT is(
  (SELECT status::text FROM public.vstudent_subscriptions),
  'active',
  'the Student can read the subscription recorded by the service'
);
SELECT is(
  (SELECT gift_status FROM public.vstudent_ucat_referrals WHERE id = 'fa443000-0000-4000-8000-000000000002'),
  'rejected',
  'the Student can read the result of the referral workflow'
);

SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000001"}', true);
INSERT INTO public.staff_tier_promotions (
  id, staff_id, from_tier_number, to_tier_number, outcome, reviewed_by
)
VALUES (
  'fa443000-0000-4000-8000-000000000003', '00000000-0000-0000-0000-000000000010',
  1, 1, 'deferred', '00000000-0000-0000-0000-000000000001'
);

SELECT set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000010"}', true);
SELECT is(
  (SELECT outcome::text FROM public.vtutor_staff_tier_promotions WHERE id = 'fa443000-0000-4000-8000-000000000003'),
  'deferred',
  'the Tutor can read the review recorded by ADMINSTAFF'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
