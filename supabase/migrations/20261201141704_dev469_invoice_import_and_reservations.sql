ALTER TABLE public.invoices ADD COLUMN stripe_due_at timestamptz;

-- Retain the Stripe customer ID behind each imported invoice and surface
-- unmatched or conflicting ownership to active AdminWeb staff.
CREATE TABLE public.stripe_dashboard_invoice_ownership (
  stripe_invoice_id text PRIMARY KEY,
  stripe_customer_id text NOT NULL,
  review_reason text CHECK (review_reason IN ('unmapped_customer', 'conflicting_student')),
  observed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.stripe_dashboard_invoice_ownership ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_dashboard_invoice_ownership FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.stripe_dashboard_invoice_ownership TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.stripe_dashboard_invoice_ownership TO service_role;
CREATE POLICY "Active admin staff can review Dashboard invoice ownership"
  ON public.stripe_dashboard_invoice_ownership FOR SELECT TO authenticated
  USING ((SELECT public.is_adminstaff_active()));

-- Existing installations may already contain conflicting historical and primary links.
CREATE VIEW public.vinternal_stripe_invoice_owners WITH (security_invoker = true) AS
SELECT mapping.stripe_customer_id, mapping.student_id
FROM public.vinternal_student_billing_customers mapping
WHERE NOT EXISTS (
  SELECT 1 FROM public.student_billing_customer_history history
  WHERE history.stripe_customer_id = mapping.stripe_customer_id
    AND public.resolve_merged_student_id(history.student_id) IS DISTINCT FROM public.resolve_merged_student_id(mapping.student_id)
);

REVOKE ALL ON public.vinternal_stripe_invoice_owners FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vinternal_stripe_invoice_owners TO service_role;

-- Observe finalized Stripe Dashboard invoices through the verified customer map.
-- Persist the invoice and lines together so a portal never sees a partial import.
CREATE FUNCTION public.sync_stripe_dashboard_invoice(
  p_customer_id text,
  p_invoice jsonb,
  p_lines jsonb
) RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_student_id uuid;
  v_invoice public.invoices%ROWTYPE;
  v_existing public.invoices%ROWTYPE;
  v_line_count integer;
  v_review_reason text;
BEGIN
  v_invoice := jsonb_populate_record(NULL::public.invoices, p_invoice);

  IF v_invoice.stripe_invoice_id IS NULL OR v_invoice.finalized_at IS NULL
    OR v_invoice.status IS NULL OR v_invoice.status NOT IN ('open', 'paid', 'void', 'uncollectible')
    OR jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid finalized Stripe invoice';
  END IF;

  -- Serialize observations for this Stripe invoice, including its first import.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_invoice.stripe_invoice_id, 469));
  SELECT * INTO v_existing
  FROM public.invoices invoice
  WHERE invoice.stripe_invoice_id = v_invoice.stripe_invoice_id
  FOR UPDATE;

  IF FOUND AND (v_existing.billing_source <> 'stripe_dashboard' OR v_existing.deleted_at IS NOT NULL) THEN
    RETURN 'existing_invoice';
  END IF;

  SELECT mapping.student_id INTO v_student_id
  FROM public.vinternal_stripe_invoice_owners mapping
  JOIN public.students student ON student.id = mapping.student_id AND student.deleted_at IS NULL
  WHERE mapping.stripe_customer_id = p_customer_id;

  v_review_reason := CASE
    WHEN v_student_id IS NULL AND EXISTS (
      SELECT 1 FROM public.vinternal_student_billing_customers mapping
      WHERE mapping.stripe_customer_id = p_customer_id
    ) THEN 'conflicting_student'
    WHEN v_student_id IS NULL THEN 'unmapped_customer'
    WHEN v_existing.id IS NOT NULL AND v_existing.student_id <> v_student_id THEN 'conflicting_student'
  END;
  INSERT INTO public.stripe_dashboard_invoice_ownership (stripe_invoice_id, stripe_customer_id, review_reason)
  VALUES (v_invoice.stripe_invoice_id, p_customer_id, v_review_reason)
  ON CONFLICT (stripe_invoice_id) DO UPDATE SET
    stripe_customer_id = excluded.stripe_customer_id,
    review_reason = excluded.review_reason,
    observed_at = statement_timestamp();

  IF v_review_reason IS NOT NULL THEN
    RETURN v_review_reason;
  END IF;
  IF v_existing.status IN ('paid', 'void', 'disputed') AND v_existing.status <> v_invoice.status
    OR v_existing.status = 'uncollectible' AND v_invoice.status = 'open' THEN
    RETURN 'stale_status';
  END IF;

  IF v_existing.id IS NULL THEN
    INSERT INTO public.invoices (
      student_id, stripe_invoice_id, stripe_invoice_number, invoice_date, billing_source, status,
      subtotal_cents, total_cents, amount_due_cents, amount_paid_cents, amount_paid_from_balance_cents,
      currency, collection_method, auto_advance, hosted_invoice_url, invoice_pdf, finalized_at, paid_at,
      stripe_due_at, voided_at, stripe_charge_id, stripe_payment_intent_id
    ) VALUES (
      v_student_id, v_invoice.stripe_invoice_id, v_invoice.stripe_invoice_number,
      (v_invoice.finalized_at AT TIME ZONE 'Australia/Adelaide')::date, 'stripe_dashboard', v_invoice.status,
      v_invoice.subtotal_cents, v_invoice.total_cents, v_invoice.amount_due_cents,
      v_invoice.amount_paid_cents, v_invoice.amount_paid_from_balance_cents, v_invoice.currency,
      v_invoice.collection_method, v_invoice.auto_advance, v_invoice.hosted_invoice_url, v_invoice.invoice_pdf,
      v_invoice.finalized_at, v_invoice.paid_at, v_invoice.stripe_due_at, v_invoice.voided_at, v_invoice.stripe_charge_id,
      v_invoice.stripe_payment_intent_id
    )
    ON CONFLICT (stripe_invoice_id) DO NOTHING
    RETURNING id INTO v_existing.id;
    IF v_existing.id IS NULL THEN
      RETURN 'existing_invoice';
    END IF;
  ELSE
    UPDATE public.invoices SET
      stripe_invoice_number = v_invoice.stripe_invoice_number,
      status = v_invoice.status,
      amount_due_cents = v_invoice.amount_due_cents,
      amount_paid_cents = v_invoice.amount_paid_cents,
      amount_paid_from_balance_cents = v_invoice.amount_paid_from_balance_cents,
      subtotal_cents = v_invoice.subtotal_cents,
      total_cents = v_invoice.total_cents,
      hosted_invoice_url = v_invoice.hosted_invoice_url,
      invoice_pdf = v_invoice.invoice_pdf,
      paid_at = v_invoice.paid_at,
      stripe_due_at = v_invoice.stripe_due_at,
      voided_at = v_invoice.voided_at,
      stripe_charge_id = COALESCE(v_invoice.stripe_charge_id, v_existing.stripe_charge_id),
      stripe_payment_intent_id = COALESCE(v_invoice.stripe_payment_intent_id, v_existing.stripe_payment_intent_id),
      updated_at = statement_timestamp()
    WHERE id = v_existing.id;
  END IF;

  INSERT INTO public.invoice_items (invoice_id, student_id, stripe_invoice_item_id, amount_cents, description)
  SELECT v_existing.id, v_student_id, line.stripe_invoice_item_id, line.amount_cents, line.description
  FROM jsonb_to_recordset(p_lines) AS line(stripe_invoice_item_id text, amount_cents integer, description text)
  ON CONFLICT (stripe_invoice_item_id)
  DO UPDATE SET amount_cents = excluded.amount_cents, description = excluded.description
  WHERE invoice_items.invoice_id = excluded.invoice_id;
  GET DIAGNOSTICS v_line_count = ROW_COUNT;
  IF v_line_count <> jsonb_array_length(p_lines) THEN
    RAISE EXCEPTION 'Stripe invoice line already belongs to another invoice';
  END IF;

  RETURN 'synced';
END;
$$;

REVOKE ALL ON FUNCTION public.sync_stripe_dashboard_invoice(text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_stripe_dashboard_invoice(text, jsonb, jsonb) TO service_role;

-- Stripe Dashboard invoices are visibility-only imports. Stripe remains responsible
-- for the external issuance, so importing history must not dispatch issuance mail.
CREATE OR REPLACE FUNCTION public.capture_invoice_domain_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  old_row JSONB := '{}'::JSONB;
  new_row JSONB := '{}'::JSONB;
  row_id UUID;
  actor_id UUID;
  invoice_id UUID;
  student_id UUID;
  entities JSONB := '[]'::JSONB;
  payload JSONB := '{}'::JSONB;
BEGIN
  IF TG_OP <> 'INSERT' THEN old_row := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN new_row := to_jsonb(NEW); END IF;
  IF COALESCE(new_row->>'billing_source', old_row->>'billing_source') = 'stripe_dashboard' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  row_id := COALESCE(NULLIF(new_row->>'id', '')::UUID, NULLIF(old_row->>'id', '')::UUID);
  actor_id := public.current_staff_id();

  invoice_id := row_id;
  student_id := COALESCE(NULLIF(new_row->>'student_id', '')::UUID, NULLIF(old_row->>'student_id', '')::UUID);
  entities := jsonb_build_array(
    public.domain_event_entity('invoice', invoice_id, 'subject', COALESCE(new_row->>'stripe_invoice_number', old_row->>'stripe_invoice_number')),
    public.domain_event_entity('student', student_id, 'related')
  );
  payload := public.invoice_lifecycle_event_payload(
    CASE WHEN TG_OP = 'DELETE' THEN old_row ELSE new_row END
  );

  IF TG_OP = 'INSERT' THEN
    PERFORM public.record_domain_event(
      'invoice.issued', 'invoice', invoice_id, entities, payload,
      COALESCE(NULLIF(new_row->>'finalized_at', '')::TIMESTAMPTZ, NULLIF(new_row->>'created_at', '')::TIMESTAMPTZ, NOW()),
      actor_id, NULL, 'invoice:' || invoice_id::TEXT || ':issued', 'billing'
    );
    IF LOWER(COALESCE(new_row->>'status', '')) = 'paid' OR new_row->'paid_at' <> 'null'::JSONB THEN
      PERFORM public.record_domain_event(
        'invoice.paid', 'invoice', invoice_id, entities, payload,
        COALESCE(NULLIF(new_row->>'paid_at', '')::TIMESTAMPTZ, NOW()),
        actor_id, NULL, 'invoice:' || invoice_id::TEXT || ':paid', 'billing'
      );
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF (old_row->'paid_at' = 'null'::JSONB AND new_row->'paid_at' <> 'null'::JSONB)
      OR (LOWER(COALESCE(old_row->>'status', '')) <> 'paid' AND LOWER(COALESCE(new_row->>'status', '')) = 'paid') THEN
      PERFORM public.record_domain_event(
        'invoice.paid', 'invoice', invoice_id, entities, payload,
        COALESCE(NULLIF(new_row->>'paid_at', '')::TIMESTAMPTZ, NOW()),
        actor_id, NULL, 'invoice:' || invoice_id::TEXT || ':paid', 'billing'
      );
    END IF;
    IF LOWER(COALESCE(old_row->>'status', '')) IS DISTINCT FROM LOWER(COALESCE(new_row->>'status', ''))
      AND LOWER(COALESCE(new_row->>'status', '')) IN ('payment_failed', 'uncollectible') THEN
      PERFORM public.record_domain_event(
        'invoice.payment_failed', 'invoice', invoice_id, entities, payload,
        NOW(), actor_id, NULL, NULL, 'billing'
      );
    END IF;
    IF (old_row->'voided_at' = 'null'::JSONB AND new_row->'voided_at' <> 'null'::JSONB)
      OR (LOWER(COALESCE(old_row->>'status', '')) <> 'void' AND LOWER(COALESCE(new_row->>'status', '')) = 'void') THEN
      PERFORM public.record_domain_event(
        'invoice.voided', 'invoice', invoice_id, entities, payload,
        COALESCE(NULLIF(new_row->>'voided_at', '')::TIMESTAMPTZ, NOW()),
        actor_id, NULL, 'invoice:' || invoice_id::TEXT || ':voided', 'billing'
      );
    END IF;
    IF COALESCE((old_row->>'is_refunded')::BOOLEAN, FALSE) = FALSE
      AND COALESCE((new_row->>'is_refunded')::BOOLEAN, FALSE) = TRUE THEN
      PERFORM public.record_domain_event(
        'invoice.refunded', 'invoice', invoice_id, entities, payload,
        COALESCE(NULLIF(new_row->>'refunded_at', '')::TIMESTAMPTZ, NOW()),
        actor_id, NULL, 'invoice:' || invoice_id::TEXT || ':refunded', 'billing'
      );
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.capture_invoice_domain_event()
  FROM PUBLIC, anon, authenticated;

CREATE TABLE public.invoice_session_reservations (
  sessions_students_id uuid PRIMARY KEY REFERENCES public.sessions_students(id) ON DELETE RESTRICT,
  operation_id uuid NOT NULL,
  origin public.invoice_billing_source NOT NULL CHECK (origin IN ('admin_manual', 'session_runner')),
  stripe_invoice_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX invoice_session_reservations_operation_idx
  ON public.invoice_session_reservations (operation_id);

CREATE TABLE public.manual_invoice_operations (
  id uuid PRIMARY KEY,
  student_id uuid NOT NULL REFERENCES public.students(id) ON DELETE RESTRICT,
  actor_staff_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  stripe_customer_id text NOT NULL,
  request jsonb NOT NULL,
  stripe_invoice_id text UNIQUE,
  invoice_id uuid UNIQUE REFERENCES public.invoices(id) ON DELETE RESTRICT,
  cancelled_at timestamptz,
  post_issue_finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.invoice_session_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.manual_invoice_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_session_reservations, public.manual_invoice_operations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoice_session_reservations, public.manual_invoice_operations TO service_role;

CREATE FUNCTION public.reserve_invoice_sessions(
  p_operation_id uuid,
  p_student_id uuid,
  p_sessions uuid[],
  p_origin public.invoice_billing_source,
  p_adjustment_id uuid DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_locked integer;
BEGIN
  PERFORM assignment.id
  FROM public.sessions_students assignment
  WHERE assignment.id = ANY(p_sessions) AND assignment.student_id = p_student_id
  ORDER BY assignment.id
  FOR UPDATE;
  GET DIAGNOSTICS v_locked = ROW_COUNT;

  IF p_sessions IS NULL OR v_locked <> cardinality(p_sessions) THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.invoice_session_reservations reservation
    WHERE reservation.sessions_students_id = ANY(p_sessions)
      AND (reservation.operation_id <> p_operation_id OR reservation.origin <> p_origin)
  ) OR EXISTS (
    SELECT 1 FROM unnest(p_sessions) AS session(id)
    WHERE NOT public.session_student_is_chargeable(session.id)
  ) OR EXISTS (
    SELECT 1 FROM public.session_billing_adjustments adjustment
    WHERE adjustment.sessions_students_id = ANY(p_sessions)
      AND adjustment.id IS DISTINCT FROM p_adjustment_id
      AND adjustment.status IN ('pending', 'processing', 'retryable', 'failed')
  ) THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.session_billing_adjustments adjustment
    WHERE adjustment.id = p_adjustment_id AND adjustment.kind = 'restoration_charge'
      AND adjustment.status = 'processing' AND adjustment.sessions_students_id = ANY(p_sessions)
  ) AND EXISTS (
    SELECT 1 FROM public.invoice_items line
    WHERE line.sessions_students_id = ANY(p_sessions)
      AND line.line_kind = 'session_charge' AND line.deleted_at IS NULL
      AND line.is_fee = false AND line.is_subsidy = false
  ) THEN
    RETURN false;
  END IF;

  INSERT INTO public.invoice_session_reservations(sessions_students_id, operation_id, origin)
  SELECT session.id, p_operation_id, p_origin FROM unnest(p_sessions) AS session(id)
  ON CONFLICT (sessions_students_id) DO NOTHING;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_invoice_sessions(uuid, uuid, uuid[], public.invoice_billing_source, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_invoice_sessions(uuid, uuid, uuid[], public.invoice_billing_source, uuid)
  TO service_role;

-- A manually issued session charge satisfies the same billing obligation as a runner charge.
CREATE OR REPLACE FUNCTION public.get_invoiced_sessions_students_ids(p_sessions_students_ids uuid[])
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT DISTINCT line.sessions_students_id
  FROM public.invoice_items line
  JOIN public.invoices invoice ON invoice.id = line.invoice_id
  WHERE line.sessions_students_id = ANY(p_sessions_students_ids)
    AND line.is_fee = false
    AND line.deleted_at IS NULL AND invoice.deleted_at IS NULL
    AND invoice.status IN ('draft', 'open', 'paid')
    AND invoice.billing_source IN ('session_runner', 'admin_manual');
$$;

CREATE FUNCTION public.begin_manual_invoice(
  p_id uuid,
  p_student_id uuid,
  p_actor_staff_id uuid,
  p_stripe_customer_id text,
  p_request jsonb,
  p_sessions uuid[]
) RETURNS public.manual_invoice_operations
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_operation public.manual_invoice_operations;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.students_billing billing
    JOIN public.students student ON student.id = billing.student_id AND student.deleted_at IS NULL
    WHERE billing.student_id = p_student_id AND billing.stripe_customer_id = p_stripe_customer_id
  ) THEN
    RAISE EXCEPTION 'Student billing customer changed' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.manual_invoice_operations(id, student_id, actor_staff_id, stripe_customer_id, request)
  VALUES (p_id, p_student_id, p_actor_staff_id, p_stripe_customer_id, p_request)
  ON CONFLICT (id) DO NOTHING
  RETURNING * INTO v_operation;

  IF FOUND THEN
    IF NOT public.reserve_invoice_sessions(p_id, p_student_id, p_sessions, 'admin_manual') THEN
      RAISE EXCEPTION 'A selected Student Session is no longer available to invoice' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    SELECT * INTO STRICT v_operation FROM public.manual_invoice_operations WHERE id = p_id FOR UPDATE;
    IF v_operation.student_id <> p_student_id OR v_operation.actor_staff_id <> p_actor_staff_id
      OR v_operation.stripe_customer_id <> p_stripe_customer_id OR v_operation.request <> p_request THEN
      RAISE EXCEPTION 'Invoice request changed; use a new draft' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF v_operation.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'Stripe cancelled this invoice; create a new draft' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_operation;
END;
$$;

REVOKE ALL ON FUNCTION public.begin_manual_invoice(uuid, uuid, uuid, text, jsonb, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_manual_invoice(uuid, uuid, uuid, text, jsonb, uuid[]) TO service_role;

-- Called only after Stripe confirms that a draft was deleted or the invoice was voided.
CREATE FUNCTION public.cancel_unpublished_manual_invoice(p_stripe_invoice_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  UPDATE public.manual_invoice_operations SET cancelled_at = COALESCE(cancelled_at, statement_timestamp())
  WHERE stripe_invoice_id = p_stripe_invoice_id AND invoice_id IS NULL
  RETURNING id INTO v_id;
  IF FOUND THEN
    DELETE FROM public.invoice_session_reservations WHERE operation_id = v_id AND origin = 'admin_manual';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_unpublished_manual_invoice(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_unpublished_manual_invoice(text) TO service_role;

-- The nightly reconciliation may settle a runner claim only when the provider
-- invoice is terminal and uncollectable, or the same invoice already owns its line.
CREATE FUNCTION public.settle_runner_invoice_reservations(p_stripe_invoice_id text, p_cancelled boolean)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_released integer;
BEGIN
  DELETE FROM public.invoice_session_reservations reservation
  WHERE reservation.origin = 'session_runner'
    AND reservation.stripe_invoice_id = p_stripe_invoice_id
    AND (p_cancelled OR EXISTS (
      SELECT 1
      FROM public.invoice_items line
      JOIN public.invoices invoice ON invoice.id = line.invoice_id
      WHERE line.sessions_students_id = reservation.sessions_students_id
        AND line.deleted_at IS NULL AND invoice.deleted_at IS NULL
        AND line.line_kind IN ('session_charge', 'restoration_charge')
        AND invoice.billing_source = 'session_runner'
        AND invoice.stripe_invoice_id = p_stripe_invoice_id
    ));
  GET DIAGNOSTICS v_released = ROW_COUNT;
  RETURN v_released;
END;
$$;

REVOKE ALL ON FUNCTION public.settle_runner_invoice_reservations(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_runner_invoice_reservations(text, boolean) TO service_role;

CREATE FUNCTION public.complete_manual_invoice(p_id uuid, p_invoice jsonb, p_lines jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_operation public.manual_invoice_operations;
  v_provider public.invoices%ROWTYPE;
  v_invoice_id uuid;
  v_expected_count integer;
  v_inserted_count integer;
BEGIN
  SELECT * INTO STRICT v_operation FROM public.manual_invoice_operations WHERE id = p_id FOR UPDATE;
  IF v_operation.invoice_id IS NOT NULL THEN RETURN v_operation.invoice_id; END IF;
  IF v_operation.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'This invoice operation was cancelled'; END IF;

  v_provider := jsonb_populate_record(NULL::public.invoices, p_invoice);
  IF v_provider.stripe_invoice_id IS NULL OR v_provider.stripe_invoice_id IS DISTINCT FROM v_operation.stripe_invoice_id
    OR v_provider.finalized_at IS NULL OR v_provider.status NOT IN ('open', 'paid', 'uncollectible') THEN
    RAISE EXCEPTION 'Expected the finalized Stripe invoice for this operation';
  END IF;

  INSERT INTO public.invoices (
    student_id, stripe_invoice_id, stripe_invoice_number, invoice_date, billing_source, status,
    subtotal_cents, total_cents, amount_due_cents, amount_paid_cents, amount_paid_from_balance_cents,
    currency, collection_method, auto_advance, hosted_invoice_url, invoice_pdf, finalized_at, paid_at, stripe_due_at
  ) VALUES (
    v_operation.student_id, v_provider.stripe_invoice_id, v_provider.stripe_invoice_number,
    (v_provider.finalized_at AT TIME ZONE 'Australia/Adelaide')::date, 'admin_manual', v_provider.status,
    v_provider.subtotal_cents, v_provider.total_cents, v_provider.amount_due_cents, v_provider.amount_paid_cents,
    v_provider.amount_paid_from_balance_cents, v_provider.currency, v_provider.collection_method, v_provider.auto_advance,
    v_provider.hosted_invoice_url, v_provider.invoice_pdf, v_provider.finalized_at, v_provider.paid_at, v_provider.stripe_due_at
  ) RETURNING id INTO v_invoice_id;

  v_expected_count := jsonb_array_length(v_operation.request->'lines');
  INSERT INTO public.invoice_items (
    invoice_id, student_id, stripe_invoice_item_id, amount_cents, description,
    sessions_students_id, session_id, line_kind
  )
  SELECT v_invoice_id, v_operation.student_id, line.stripe_invoice_item_id,
    line.amount_cents, line.description, assignment.id, assignment.session_id,
    CASE WHEN assignment.id IS NOT NULL THEN 'session_charge' END
  FROM jsonb_to_recordset(p_lines) AS line(
    stripe_invoice_item_id text, amount_cents integer, description text, sessions_students_id uuid
  )
  LEFT JOIN public.invoice_session_reservations reservation
    ON reservation.operation_id = p_id AND reservation.origin = 'admin_manual'
    AND reservation.sessions_students_id = line.sessions_students_id
  LEFT JOIN public.sessions_students assignment
    ON assignment.id = reservation.sessions_students_id AND assignment.student_id = v_operation.student_id
  WHERE line.sessions_students_id IS NULL OR assignment.id IS NOT NULL;
  GET DIAGNOSTICS v_inserted_count = ROW_COUNT;
  IF v_inserted_count IS DISTINCT FROM v_expected_count THEN
    RAISE EXCEPTION 'Finalized manual invoice lines do not match its reserved request';
  END IF;

  UPDATE public.manual_invoice_operations SET invoice_id = v_invoice_id WHERE id = p_id;
  DELETE FROM public.invoice_session_reservations WHERE operation_id = p_id AND origin = 'admin_manual';
  RETURN v_invoice_id;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_manual_invoice(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_manual_invoice(uuid, jsonb, jsonb) TO service_role;
CREATE FUNCTION public.get_manual_invoice_sessions(p_student_id uuid)
RETURNS TABLE (
  sessions_students_id uuid,
  student_id uuid,
  session_name text,
  session_start_at timestamptz,
  session_end_at timestamptz,
  subject_id uuid,
  billing_type public.billing_type
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT assignment.id, assignment.student_id,
    COALESCE(NULLIF(session.short_name, ''), NULLIF(session.long_name, ''), 'Student Session'),
    session.start_at, session.end_at, COALESCE(session.subject_id, class.subject_id), session.billing_type
  FROM public.sessions_students assignment
  JOIN public.sessions session ON session.id = assignment.session_id
  LEFT JOIN public.classes class ON class.id = session.class_id
  WHERE assignment.student_id = p_student_id
    AND public.session_student_is_chargeable(assignment.id)
    AND NOT EXISTS (
      SELECT 1 FROM public.invoice_session_reservations reservation
      WHERE reservation.sessions_students_id = assignment.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.invoice_items line
      WHERE line.sessions_students_id = assignment.id
        AND line.line_kind = 'session_charge' AND line.deleted_at IS NULL
        AND line.is_fee = false AND line.is_subsidy = false
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.session_billing_adjustments adjustment
      WHERE adjustment.sessions_students_id = assignment.id
        AND adjustment.status IN ('pending', 'processing', 'retryable', 'failed')
    )
  ORDER BY session.start_at DESC, assignment.id;
$$;

REVOKE ALL ON FUNCTION public.get_manual_invoice_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_manual_invoice_sessions(uuid) TO service_role;

-- Student invoice visibility follows the verified mapping, including after a mapping changes.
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
  AND (i.billing_source <> 'stripe_dashboard' OR EXISTS (
    SELECT 1 FROM public.stripe_dashboard_invoice_ownership owner
    JOIN public.vinternal_stripe_invoice_owners mapping
      ON mapping.stripe_customer_id = owner.stripe_customer_id
    WHERE owner.stripe_invoice_id = i.stripe_invoice_id
      AND owner.review_reason IS NULL AND mapping.student_id = i.student_id
  ))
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

GRANT SELECT ON public.vstudent_invoices TO authenticated;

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
  AND (i.billing_source <> 'stripe_dashboard' OR EXISTS (
    SELECT 1 FROM public.stripe_dashboard_invoice_ownership owner
    JOIN public.vinternal_stripe_invoice_owners mapping
      ON mapping.stripe_customer_id = owner.stripe_customer_id
    WHERE owner.stripe_invoice_id = i.stripe_invoice_id
      AND owner.review_reason IS NULL AND mapping.student_id = i.student_id
  ))
  AND ii.deleted_at IS NULL
ORDER BY ii.created_at DESC;

GRANT SELECT ON public.vstudent_invoice_items TO authenticated;

-- Historical invoice ownership leaves the student's payment method and primary customer intact.
CREATE FUNCTION public.link_student_historical_stripe_customer(p_student_id uuid, p_customer_id text, p_actor_staff_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_existing_student_id uuid;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_customer_id, 470));
  IF NOT EXISTS (
    SELECT 1 FROM public.students_billing billing
    JOIN public.students student ON student.id = billing.student_id AND student.deleted_at IS NULL
    WHERE billing.student_id = p_student_id AND billing.stripe_customer_id IS NOT NULL
  ) THEN
    RETURN false;
  END IF;

  SELECT student_id INTO v_existing_student_id
  FROM public.vinternal_student_billing_customers WHERE stripe_customer_id = p_customer_id;
  IF v_existing_student_id IS NOT NULL THEN
    RETURN v_existing_student_id = p_student_id;
  END IF;

  INSERT INTO public.student_billing_customer_history(stripe_customer_id, student_id, billing_snapshot)
  VALUES (p_customer_id, p_student_id, jsonb_build_object('source', 'stripe_sync', 'staff_id', p_actor_staff_id))
  ON CONFLICT (stripe_customer_id) DO NOTHING;
  RETURN EXISTS (
    SELECT 1 FROM public.student_billing_customer_history
    WHERE stripe_customer_id = p_customer_id AND student_id = p_student_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.link_student_historical_stripe_customer(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_student_historical_stripe_customer(uuid, text, uuid) TO service_role;

CREATE FUNCTION public.get_mapped_dashboard_invoice_reviews()
RETURNS SETOF text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT owner.stripe_invoice_id
  FROM public.stripe_dashboard_invoice_ownership owner
  JOIN public.vinternal_stripe_invoice_owners mapping ON mapping.stripe_customer_id = owner.stripe_customer_id
  JOIN public.students student ON student.id = mapping.student_id AND student.deleted_at IS NULL
  LEFT JOIN public.invoices invoice
    ON invoice.stripe_invoice_id = owner.stripe_invoice_id AND invoice.deleted_at IS NULL
  WHERE owner.review_reason IS NOT NULL
    AND (invoice.id IS NULL OR invoice.student_id = mapping.student_id)
  ORDER BY owner.observed_at, owner.stripe_invoice_id
  LIMIT 50;
$$;

REVOKE ALL ON FUNCTION public.get_mapped_dashboard_invoice_reviews() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_mapped_dashboard_invoice_reviews() TO service_role;

-- All primary and historical writers, including checkout, share the customer lock.
CREATE FUNCTION public.guard_stripe_billing_customer_owner()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.stripe_customer_id IS NULL THEN RETURN NEW; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(NEW.stripe_customer_id, 470));

  IF EXISTS (
    SELECT 1 FROM public.students_billing billing
    WHERE TG_TABLE_NAME = 'student_billing_customer_history'
      AND billing.stripe_customer_id = NEW.stripe_customer_id
      AND public.resolve_merged_student_id(billing.student_id) IS DISTINCT FROM public.resolve_merged_student_id(NEW.student_id)
  ) OR EXISTS (
    SELECT 1 FROM public.student_billing_customer_history history
    WHERE TG_TABLE_NAME = 'students_billing'
      AND history.stripe_customer_id = NEW.stripe_customer_id
      AND public.resolve_merged_student_id(history.student_id) IS DISTINCT FROM public.resolve_merged_student_id(NEW.student_id)
  ) THEN
    RAISE EXCEPTION 'This Stripe customer already belongs to another student' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_stripe_billing_customer_owner() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER stripe_billing_primary_owner
  BEFORE INSERT OR UPDATE OF stripe_customer_id, student_id ON public.students_billing
  FOR EACH ROW EXECUTE FUNCTION public.guard_stripe_billing_customer_owner();
CREATE TRIGGER stripe_billing_history_owner
  BEFORE INSERT OR UPDATE OF stripe_customer_id, student_id ON public.student_billing_customer_history
  FOR EACH ROW EXECUTE FUNCTION public.guard_stripe_billing_customer_owner();

CREATE VIEW public.vadmin_manual_invoice_review
WITH (security_invoker = false, security_barrier = true)
AS
SELECT operation.id, operation.student_id, operation.stripe_invoice_id, operation.created_at, operation.invoice_id
FROM public.manual_invoice_operations operation
WHERE (SELECT public.is_adminstaff_active())
  AND operation.post_issue_finished_at IS NULL AND operation.cancelled_at IS NULL
  AND operation.created_at < now() - interval '15 minutes';

REVOKE ALL ON public.vadmin_manual_invoice_review FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vadmin_manual_invoice_review TO authenticated;

-- An operation without a saved Stripe reference cannot attach lines or finalize.
-- Fence late workers before releasing stale claims.
CREATE FUNCTION public.settle_expired_unbound_invoice_claims(p_manual_operation_id uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_released integer;
  v_id uuid;
BEGIN
  IF p_manual_operation_id IS NULL THEN
    DELETE FROM public.invoice_session_reservations
    WHERE origin = 'session_runner' AND stripe_invoice_id IS NULL
      AND created_at < now() - interval '23 hours';
  ELSE
    UPDATE public.manual_invoice_operations SET cancelled_at = statement_timestamp()
    WHERE id = p_manual_operation_id AND stripe_invoice_id IS NULL AND invoice_id IS NULL AND cancelled_at IS NULL
      AND created_at < now() - interval '23 hours'
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RETURN 0; END IF;

    DELETE FROM public.invoice_session_reservations WHERE operation_id = v_id AND origin = 'admin_manual';
  END IF;
  GET DIAGNOSTICS v_released = ROW_COUNT;
  RETURN v_released;
END;
$$;

REVOKE ALL ON FUNCTION public.settle_expired_unbound_invoice_claims(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_expired_unbound_invoice_claims(uuid) TO service_role;
