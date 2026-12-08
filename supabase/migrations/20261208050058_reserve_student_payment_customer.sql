-- Freeze the Stripe API v1 create parameters before calling Stripe. Pending
-- reservations survive Edge worker retries and are removed once linked.
CREATE TABLE public.student_payment_customer_setups (
  student_id uuid PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  email text,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.student_payment_customer_setups ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.student_payment_customer_setups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.student_payment_customer_setups TO service_role;

CREATE FUNCTION public.service_prepare_student_payment_customer(
  p_student_id uuid, p_email text, p_name text
)
RETURNS TABLE (
  stripe_customer_id text,
  reservation_id uuid,
  customer_email text,
  customer_name text,
  reserved_at timestamptz
)
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_customer_id text;
BEGIN
  -- Serialize preparation and completion for one student without holding a
  -- database lock during the Stripe request.
  PERFORM s.id FROM public.students s WHERE s.id = p_student_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT b.stripe_customer_id INTO v_customer_id
  FROM public.students_billing b WHERE b.student_id = p_student_id;
  IF v_customer_id IS NOT NULL THEN
    RETURN QUERY SELECT v_customer_id, NULL::uuid, NULL::text, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  INSERT INTO public.student_payment_customer_setups (student_id, email, name)
  VALUES (p_student_id, p_email, p_name)
  ON CONFLICT (student_id) DO NOTHING;

  RETURN QUERY SELECT NULL::text, s.id, s.email, s.name, s.created_at
  FROM public.student_payment_customer_setups s WHERE s.student_id = p_student_id;
END;
$$;

CREATE FUNCTION public.service_complete_student_payment_customer(
  p_student_id uuid, p_reservation_id uuid, p_stripe_customer_id text
)
RETURNS text
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_customer_id text;
BEGIN
  PERFORM s.id FROM public.students s WHERE s.id = p_student_id FOR NO KEY UPDATE;

  IF EXISTS (
    SELECT 1 FROM public.student_payment_customer_setups s
    WHERE s.student_id = p_student_id AND s.id = p_reservation_id
  ) THEN
    INSERT INTO public.students_billing (student_id, stripe_customer_id)
    VALUES (p_student_id, p_stripe_customer_id)
    ON CONFLICT (student_id) DO NOTHING;

    DELETE FROM public.student_payment_customer_setups
    WHERE student_id = p_student_id AND id = p_reservation_id;
  END IF;

  SELECT b.stripe_customer_id INTO v_customer_id
  FROM public.students_billing b WHERE b.student_id = p_student_id;
  RETURN v_customer_id;
END;
$$;

REVOKE ALL ON FUNCTION public.service_prepare_student_payment_customer(uuid, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.service_complete_student_payment_customer(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.service_prepare_student_payment_customer(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.service_complete_student_payment_customer(uuid, uuid, text) TO service_role;
