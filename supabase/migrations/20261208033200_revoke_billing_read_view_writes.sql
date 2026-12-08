-- DEV-443: Portal billing, UCAT referral and tutor pay views are read facades.
-- Approved writes use base tables or RPCs through application workflows.
REVOKE INSERT, UPDATE, DELETE ON TABLE
  public.vstudent_billing,
  public.vstudent_subscriptions,
  public.vstudent_ucat_referral_access_gifts,
  public.vstudent_ucat_referral_bill_rewards,
  public.vstudent_ucat_referral_codes,
  public.vstudent_ucat_referrals,
  public.vtutor_pay_tiers,
  public.vtutor_pay_tier_requirements,
  public.vtutor_staff_tier_promotions
FROM PUBLIC, anon, authenticated;
