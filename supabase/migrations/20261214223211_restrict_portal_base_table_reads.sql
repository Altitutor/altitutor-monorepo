-- Portal reads use their existing scoped facade or authenticated application
-- route. Keep AdminStaff policies and service_role access unchanged.
DROP POLICY "Tutors read print connector state"
  ON public.print_connector_state;

-- Tutor offline gating already uses is_print_connector_online(), which exposes
-- only a boolean rather than connector host labels, metrics or capabilities.
DROP POLICY "Students read own online product relationships"
  ON public.student_online_product_relationships;

DROP POLICY "Students read own UCAT communication preferences"
  ON public.ucat_communication_preferences;
