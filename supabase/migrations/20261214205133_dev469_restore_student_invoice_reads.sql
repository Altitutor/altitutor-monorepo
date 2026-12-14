-- Nested invoker views check the original caller's access to the service-only
-- mappings. Resolve import eligibility in a private, caller-scoped predicate.
CREATE FUNCTION private.can_read_dashboard_invoice(p_student_id uuid, p_stripe_invoice_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.stripe_dashboard_invoice_ownership owner
    JOIN public.vinternal_stripe_invoice_owners mapping
      ON mapping.stripe_customer_id = owner.stripe_customer_id
    WHERE owner.stripe_invoice_id = p_stripe_invoice_id
      AND owner.review_reason IS NULL
      AND mapping.student_id = p_student_id
      AND p_student_id = (SELECT public.current_student_id())
  );
$$;

REVOKE ALL ON FUNCTION private.can_read_dashboard_invoice(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.can_read_dashboard_invoice(uuid, text) TO authenticated;

CREATE OR REPLACE VIEW public.vstudent_invoices
WITH (security_invoker = false)
AS
SELECT
  i.id,
  i.student_id,
  i.stripe_invoice_id,
  i.stripe_invoice_number,
  i.invoice_date,
  i.amount_due_cents,
  i.amount_paid_cents,
  i.currency,
  i.status,
  i.receipt_url,
  i.hosted_invoice_url,
  i.invoice_pdf,
  i.created_at,
  i.paid_at,
  i.finalized_at,
  i.billing_source,
  i.student_subscription_id,
  COUNT(ii.id) AS item_count,
  SUM(CASE WHEN NOT ii.is_subsidy THEN ii.amount_cents ELSE 0 END) AS total_charges_cents,
  SUM(CASE WHEN ii.is_subsidy THEN ABS(ii.amount_cents) ELSE 0 END) AS total_subsidies_cents,
  i.total_cents,
  (i.stripe_due_at AT TIME ZONE 'Australia/Adelaide')::date AS stripe_due_on
FROM public.invoices i
LEFT JOIN public.invoice_items ii ON ii.invoice_id = i.id AND ii.deleted_at IS NULL
WHERE i.student_id = (SELECT public.current_student_id())
  AND i.deleted_at IS NULL
  AND (i.billing_source <> 'stripe_dashboard'
    OR private.can_read_dashboard_invoice(i.student_id, i.stripe_invoice_id))
GROUP BY
  i.id,
  i.student_id,
  i.stripe_invoice_id,
  i.stripe_invoice_number,
  i.invoice_date,
  i.amount_due_cents,
  i.amount_paid_cents,
  i.currency,
  i.status,
  i.receipt_url,
  i.hosted_invoice_url,
  i.invoice_pdf,
  i.created_at,
  i.paid_at,
  i.finalized_at,
  i.billing_source,
  i.student_subscription_id
ORDER BY i.invoice_date DESC, i.created_at DESC;

CREATE OR REPLACE VIEW public.vstudent_invoice_items
WITH (security_invoker = false)
AS
SELECT
  ii.id,
  ii.invoice_id,
  ii.sessions_students_id,
  ii.amount_cents,
  ii.description,
  ii.is_subsidy,
  ii.session_id,
  ii.student_id,
  ii.created_at,
  s.start_at AS session_start_at,
  s.end_at AS session_end_at,
  s.type AS session_type,
  sub.name AS subject_name,
  sub.curriculum AS subject_curriculum
FROM public.invoice_items ii
JOIN public.invoices i ON i.id = ii.invoice_id
LEFT JOIN public.sessions s ON s.id = ii.session_id
LEFT JOIN public.subjects sub ON sub.id = s.subject_id
WHERE i.student_id = (SELECT public.current_student_id())
  AND i.deleted_at IS NULL
  AND (i.billing_source <> 'stripe_dashboard'
    OR private.can_read_dashboard_invoice(i.student_id, i.stripe_invoice_id))
  AND ii.deleted_at IS NULL
ORDER BY ii.created_at DESC;
