-- A scheduled Staff end takes effect on its recorded boundary. The existing
-- views and policies require effective coverage and keep their other access rules.

CREATE OR REPLACE VIEW public.vtutor_students AS
 SELECT DISTINCT student.id,
    student.first_name,
    student.last_name,
    student.status,
    student.school,
    student.curriculum,
    student.year_level,
    student.availability_monday,
    student.availability_tuesday,
    student.availability_wednesday,
    student.availability_thursday,
    student.availability_friday,
    student.availability_saturday_am,
    student.availability_saturday_pm,
    student.availability_sunday_am,
    student.availability_sunday_pm,
    student.created_at,
    student.updated_at,
    student.account_class
   FROM public.students student
  WHERE (student.id IN ( SELECT class_student.student_id
           FROM (public.classes_students class_student
             JOIN public.classes_staff class_staff ON ((class_staff.class_id = class_student.class_id)))
             JOIN public.classes live_class ON live_class.id = class_staff.class_id AND live_class.deleted_at IS NULL
          WHERE ((class_staff.staff_id = public.current_tutor_id()) AND ((class_staff.assigned_at <= now() AND (class_staff.unassigned_at IS NULL OR class_staff.unassigned_at > now()))) AND ((class_student.enrolled_at <= now() AND (class_student.unenrolled_at IS NULL OR class_student.unenrolled_at > now()))))
        UNION
         SELECT session_student.student_id
           FROM (public.sessions_students session_student
             JOIN public.sessions_staff session_staff ON ((session_staff.session_id = session_student.session_id)))
          WHERE (session_staff.staff_id = public.current_tutor_id())))
  ORDER BY student.first_name, student.last_name;

CREATE OR REPLACE VIEW public.vtutor_subjects AS
 SELECT retained_view.id,
    retained_view.name,
    retained_view.curriculum,
    retained_view.discipline,
    retained_view.level,
    retained_view.color,
    retained_view.year_level,
    retained_view.short_name,
    retained_view.long_name,
    retained_view.created_at,
    retained_view.updated_at
   FROM ( SELECT DISTINCT sub.id,
            sub.name,
            sub.curriculum,
            sub.discipline,
            sub.level,
            sub.color,
            sub.year_level,
            sub.short_name,
            sub.long_name,
            sub.created_at,
            sub.updated_at
           FROM public.subjects sub
          WHERE (sub.id IN ( SELECT ss.subject_id
                   FROM public.staff_subjects ss
                  WHERE (ss.staff_id = public.current_tutor_id())
                UNION
                 SELECT c.subject_id
                   FROM (public.classes c
                     JOIN public.classes_staff cs ON ((cs.class_id = c.id)))
                  WHERE ((cs.staff_id = public.current_tutor_id()) AND ((cs.assigned_at <= now() AND (cs.unassigned_at IS NULL OR cs.unassigned_at > now()))) AND (c.subject_id IS NOT NULL) AND (c.deleted_at IS NULL))))) retained_view
  WHERE (NOT (EXISTS ( SELECT 1
           FROM public.subjects retired
          WHERE ((retired.id = retained_view.id) AND (retired.deleted_at IS NOT NULL)))));

CREATE OR REPLACE VIEW public.vadmin_reconciliation_unassigned_classes AS
 SELECT c.id AS class_id,
    TRIM(BOTH FROM COALESCE(NULLIF(TRIM(BOTH FROM COALESCE(c.short_name, ''::text)), ''::text), NULLIF(TRIM(BOTH FROM COALESCE(sub.short_name, ''::text)), ''::text), NULLIF(TRIM(BOTH FROM COALESCE(sub.name, ''::text)), ''::text), NULLIF(TRIM(BOTH FROM COALESCE(c.long_name, ''::text)), ''::text), NULLIF(TRIM(BOTH FROM COALESCE(sub.long_name, ''::text)), ''::text), 'Class'::text)) AS class_display_name,
    c.subject_id,
    sub.name AS subject_name,
    c.day_of_week,
    c.start_time,
    c.end_time,
    c.status AS class_status,
    c.room,
    c.level,
    ( SELECT (count(*))::integer AS count
           FROM public.classes_students cs
          WHERE ((cs.class_id = c.id) AND ((cs.enrolled_at <= now() AND (cs.unenrolled_at IS NULL OR cs.unenrolled_at > now()))))) AS student_count,
    c.created_at,
    c.updated_at
   FROM (public.classes c
     LEFT JOIN public.subjects sub ON ((sub.id = c.subject_id)))
  WHERE ((c.status = 'ACTIVE'::text) AND c.deleted_at IS NULL AND (NOT (EXISTS ( SELECT 1
           FROM public.classes_staff csf
          WHERE ((csf.class_id = c.id) AND ((csf.assigned_at <= now() AND (csf.unassigned_at IS NULL OR csf.unassigned_at > now()))))))));

CREATE OR REPLACE VIEW public.vtutor_classes AS
 SELECT retained_view.id,
    retained_view.day_of_week,
    retained_view.start_time,
    retained_view.end_time,
    retained_view.room,
    retained_view.level,
    retained_view.status,
    retained_view.subject_id,
    retained_view.created_at,
    retained_view.updated_at,
    retained_view.short_name,
    retained_view.long_name,
    retained_view.subject_name,
    retained_view.subject_curriculum,
    retained_view.subject_discipline,
    retained_view.subject_level,
    retained_view.subject_color,
    retained_view.subject_year_level,
    retained_view.schedule_summary_short,
    retained_view.schedule_summary_long,
    retained_view.schedule_weekdays,
    retained_view.next_session_start_at,
    retained_view.schedule_rows,
    retained_view.session_start_date,
    retained_view.session_end_date,
    retained_view.schedule_timezone,
    retained_view.cohort_label,
    retained_view.schedule_frequency_weeks,
    retained_view.schedule_anchor_date,
    retained_view.session_type
   FROM ( SELECT class.id,
            class.day_of_week,
            class.start_time,
            class.end_time,
            class.room,
            class.level,
            class.status,
            class.subject_id,
            class.created_at,
            class.updated_at,
            class.short_name,
            class.long_name,
            subject.name AS subject_name,
            subject.curriculum AS subject_curriculum,
            subject.discipline AS subject_discipline,
            subject.level AS subject_level,
            subject.color AS subject_color,
            subject.year_level AS subject_year_level,
            class.schedule_summary_short,
            class.schedule_summary_long,
            class.schedule_weekdays,
            class.next_session_start_at,
            class.schedule_rows,
            class.session_start_date,
            class.session_end_date,
            class.schedule_timezone,
            class.cohort_label,
            class.schedule_frequency_weeks,
            class.schedule_anchor_date,
            class.session_type
           FROM (public.classes class
             LEFT JOIN public.subjects subject ON ((subject.id = class.subject_id)))
          WHERE ((class.id IN ( SELECT assignment.class_id
                   FROM public.classes_staff assignment
                  WHERE ((assignment.staff_id = ( SELECT public.current_tutor_id() AS current_tutor_id)) AND ((assignment.assigned_at <= now() AND (assignment.unassigned_at IS NULL OR assignment.unassigned_at > now())))))) AND (class.status = 'ACTIVE'::text))) retained_view
  WHERE (NOT (EXISTS ( SELECT 1
           FROM public.classes retired
          WHERE ((retired.id = retained_view.id) AND (retired.deleted_at IS NOT NULL)))));

CREATE OR REPLACE VIEW public.vstudent_classes
WITH (security_invoker = false)
AS
SELECT
  enrollment.id AS enrollment_id,
  enrollment.student_id,
  class.id AS class_id,
  enrollment.enrolled_at,
  enrollment.enrolled_by,
  enrollment.unenrolled_at,
  enrollment.unenrolled_by,
  enrollment.created_at AS enrollment_created_at,
  enrollment.updated_at AS enrollment_updated_at,
  CASE
    WHEN class.session_type = 'HOMEWORK_HELP'::public.session_type THEN 'DROP_IN'
    WHEN enrollment.unenrolled_at IS NULL OR enrollment.unenrolled_at > now() THEN 'ACTIVE'
    ELSE 'INACTIVE'
  END AS enrollment_status,
  class.day_of_week,
  class.start_time,
  class.end_time,
  class.room,
  class.level AS class_level,
  class.status AS class_status,
  class.subject_id,
  subject.name AS subject_name,
  subject.curriculum AS subject_curriculum,
  subject.discipline AS subject_discipline,
  subject.level AS subject_level,
  subject.color AS subject_color,
  subject.year_level AS subject_year_level,
  class.short_name,
  class.long_name,
  class.schedule_summary_short,
  class.schedule_summary_long,
  class.schedule_weekdays,
  class.next_session_start_at,
  class.schedule_rows,
  class.session_start_date,
  class.session_end_date,
  class.schedule_timezone,
  class.cohort_label,
  class.schedule_frequency_weeks,
  class.schedule_anchor_date,
  class.session_type
FROM public.classes class
LEFT JOIN public.classes_students enrollment
  ON enrollment.class_id = class.id
  AND enrollment.student_id = (SELECT public.current_student_id())
  AND enrollment.enrolled_at <= now()
LEFT JOIN public.subjects subject ON subject.id = class.subject_id
WHERE class.deleted_at IS NULL AND (enrollment.student_id IS NOT NULL
   OR (
     class.session_type = 'HOMEWORK_HELP'::public.session_type
     AND class.status = 'ACTIVE'
     AND class.next_session_start_at IS NOT NULL
     AND (SELECT public.is_current_student_active_in_person())
   ));

GRANT SELECT ON public.vstudent_classes TO authenticated;

CREATE OR REPLACE VIEW public.vstudent_class_detail AS
 SELECT class.id AS class_id,
    class.day_of_week,
    class.start_time,
    class.end_time,
    class.room,
    class.level AS class_level,
    class.status AS class_status,
    class.subject_id,
    subject.name AS subject_name,
    subject.curriculum AS subject_curriculum,
    subject.discipline AS subject_discipline,
    subject.level AS subject_level,
    subject.color AS subject_color,
    ( SELECT json_agg(json_build_object('id', student.id, 'first_name', student.first_name, 'last_name', student.last_name, 'year_level', student.year_level)) AS json_agg
           FROM (public.classes_students enrollment
             JOIN public.students student ON ((student.id = enrollment.student_id)))
          WHERE ((enrollment.class_id = class.id) AND ((enrollment.enrolled_at <= now() AND (enrollment.unenrolled_at IS NULL OR enrollment.unenrolled_at > now()))) AND public.is_student_peer_visible(student.id, student.account_class))) AS students,
    ( SELECT json_agg(json_build_object('id', staff.id, 'first_name', staff.first_name, 'last_name', staff.last_name, 'role', staff.role, 'subjects', ( SELECT json_agg(json_build_object('id', staff_subject.id, 'name', staff_subject.name)) AS json_agg
                   FROM (public.staff_subjects link
                     JOIN public.subjects staff_subject ON ((staff_subject.id = link.subject_id)))
                  WHERE (link.staff_id = staff.id)))) AS json_agg
           FROM public.staff staff
           WHERE EXISTS (
             SELECT 1 FROM public.classes_staff assignment
             WHERE assignment.class_id = class.id AND assignment.staff_id = staff.id
               AND (assignment.assigned_at <= now() AND (assignment.unassigned_at IS NULL OR assignment.unassigned_at > now()))
           )) AS staff,
    class.short_name,
    class.long_name,
    class.schedule_summary_short,
    class.schedule_summary_long,
    class.schedule_weekdays,
    class.next_session_start_at,
    class.schedule_rows,
    class.session_start_date,
    class.session_end_date,
    class.schedule_timezone,
    class.cohort_label,
    class.schedule_frequency_weeks,
    class.schedule_anchor_date,
    class.session_type
   FROM (public.classes class
     LEFT JOIN public.subjects subject ON ((subject.id = class.subject_id)))
  WHERE class.deleted_at IS NULL AND ((EXISTS ( SELECT 1
           FROM public.classes_students enrollment
          WHERE ((enrollment.class_id = class.id) AND (enrollment.student_id = ( SELECT public.current_student_id() AS current_student_id)) AND ((enrollment.enrolled_at <= now() AND (enrollment.unenrolled_at IS NULL OR enrollment.unenrolled_at > now())))))) OR ((class.session_type = 'HOMEWORK_HELP'::public.session_type) AND (class.status = 'ACTIVE'::text) AND (class.next_session_start_at IS NOT NULL) AND ( SELECT public.is_current_student_active_in_person() AS is_current_student_active_in_person)));

CREATE OR REPLACE VIEW public.vtutor_flashcard_review_history AS
 SELECT l.id,
    l.student_id,
    l.review_card_id,
    l.action,
    l.rating,
    l.answered_at,
    l.duration_ms,
    l.pre_state,
    l.post_state,
    l.undone_at,
    f.topic_id,
    t.subject_id
   FROM (((public.student_flashcard_review_logs l
     JOIN public.flashcard_review_cards rc ON ((rc.id = l.review_card_id)))
     JOIN public.flashcards f ON ((f.id = rc.flashcard_id)))
     JOIN public.topics t ON ((t.id = f.topic_id)))
  WHERE (EXISTS ( SELECT 1
           FROM ((public.classes_students cs
             JOIN public.classes_staff cstaff ON (((cstaff.class_id = cs.class_id) AND ((cstaff.assigned_at <= now() AND (cstaff.unassigned_at IS NULL OR cstaff.unassigned_at > now()))))))
             JOIN public.classes c ON ((c.id = cs.class_id)))
          WHERE ((cs.student_id = l.student_id) AND ((cs.enrolled_at <= now() AND (cs.unenrolled_at IS NULL OR cs.unenrolled_at > now()))) AND (cstaff.staff_id = public.current_tutor_id()) AND (c.subject_id = t.subject_id) AND (c.deleted_at IS NULL))));

CREATE OR REPLACE VIEW public.vtutor_class_detail AS
 SELECT class.id AS class_id,
    class.day_of_week,
    class.start_time,
    class.end_time,
    class.room,
    class.level AS class_level,
    class.status AS class_status,
    class.subject_id,
    class.created_at,
    class.updated_at,
    class.short_name,
    class.long_name,
    subject.name AS subject_name,
    subject.curriculum AS subject_curriculum,
    subject.discipline AS subject_discipline,
    subject.level AS subject_level,
    subject.color AS subject_color,
    subject.year_level AS subject_year_level,
    ( SELECT json_agg(json_build_object('id', student.id, 'first_name', student.first_name, 'last_name', student.last_name, 'status', student.status, 'school', student.school, 'curriculum', student.curriculum, 'year_level', student.year_level, 'availability_monday', student.availability_monday, 'availability_tuesday', student.availability_tuesday, 'availability_wednesday', student.availability_wednesday, 'availability_thursday', student.availability_thursday, 'availability_friday', student.availability_friday, 'availability_saturday_am', student.availability_saturday_am, 'availability_saturday_pm', student.availability_saturday_pm, 'availability_sunday_am', student.availability_sunday_am, 'availability_sunday_pm', student.availability_sunday_pm, 'account_class', student.account_class, 'enrollment_id', enrollment.id, 'enrolled_at', enrollment.enrolled_at, 'unenrolled_at', enrollment.unenrolled_at)) AS json_agg
           FROM (public.classes_students enrollment
             JOIN public.students student ON ((student.id = enrollment.student_id)))
          WHERE ((enrollment.class_id = class.id) AND ((enrollment.enrolled_at <= now() AND (enrollment.unenrolled_at IS NULL OR enrollment.unenrolled_at > now()))))) AS students,
    ( SELECT json_agg(json_build_object('id', staff.id, 'first_name', staff.first_name, 'last_name', staff.last_name, 'email', staff.email, 'phone', staff.phone_number, 'role', staff.role, 'status', staff.status, 'classes_staff_id', assignment.id, 'classes_staff_status', 'ACTIVE'::text)) AS json_agg
           FROM (
             SELECT DISTINCT ON (coverage.staff_id) coverage.id, coverage.staff_id
             FROM public.classes_staff coverage
             WHERE coverage.class_id = class.id
               AND (coverage.assigned_at <= now() AND (coverage.unassigned_at IS NULL OR coverage.unassigned_at > now()))
             ORDER BY coverage.staff_id, coverage.assigned_at DESC, coverage.id
           ) assignment
           JOIN public.staff staff ON staff.id = assignment.staff_id) AS staff,
    class.schedule_summary_short,
    class.schedule_summary_long,
    class.schedule_weekdays,
    class.next_session_start_at,
    class.schedule_rows,
    class.session_start_date,
    class.session_end_date,
    class.schedule_timezone,
    class.cohort_label,
    class.schedule_frequency_weeks,
    class.schedule_anchor_date,
    class.session_type
   FROM (public.classes class
     LEFT JOIN public.subjects subject ON ((subject.id = class.subject_id)))
  WHERE class.deleted_at IS NULL AND (class.id IN ( SELECT assignment.class_id
           FROM public.classes_staff assignment
          WHERE ((assignment.staff_id = ( SELECT public.current_tutor_id() AS current_tutor_id)) AND ((assignment.assigned_at <= now() AND (assignment.unassigned_at IS NULL OR assignment.unassigned_at > now()))))));

CREATE OR REPLACE FUNCTION public.can_tutor_access_subject(subject_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_tutor_id UUID;
BEGIN
  -- Get current tutor's staff ID
  SELECT id INTO v_tutor_id
  FROM public.staff
  WHERE user_id = (select auth.uid())
    AND role = 'TUTOR'
    AND status = 'ACTIVE'
  LIMIT 1;

  -- If not a tutor, deny access
  IF v_tutor_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Check if tutor has access to this subject via:
  -- 1. Direct link (staff_subjects)
  -- 2. Indirect link (classes_staff -> classes -> subjects)
  RETURN EXISTS (
    SELECT 1
    FROM public.staff_subjects ss
    WHERE ss.staff_id = v_tutor_id
      AND ss.subject_id = can_tutor_access_subject.subject_id

    UNION

    SELECT 1
    FROM public.classes_staff cs
    JOIN public.classes c ON c.id = cs.class_id
    WHERE c.deleted_at IS NULL AND cs.staff_id = v_tutor_id
      AND (cs.assigned_at <= now() AND (cs.unassigned_at IS NULL OR cs.unassigned_at > now()))
      AND c.subject_id = can_tutor_access_subject.subject_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.is_ucat_tutor()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.staff_subjects ss
    WHERE ss.staff_id = public.current_tutor_id()
      AND ss.subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1)
  )
  OR EXISTS (
    SELECT 1
    FROM public.classes c
    JOIN public.classes_staff cs ON c.id = cs.class_id
    WHERE c.deleted_at IS NULL AND c.subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1)
      AND cs.staff_id = public.current_tutor_id()
      AND (cs.assigned_at <= now() AND (cs.unassigned_at IS NULL OR cs.unassigned_at > now()))
  );
$function$;

CREATE OR REPLACE FUNCTION public.interview_tutor_id(p_user_id uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 SELECT st.id FROM public.staff st WHERE st.user_id = p_user_id AND st.status IN ('ACTIVE','TRIAL')
 AND EXISTS (SELECT 1 FROM public.subjects sub WHERE lower(btrim(sub.name)) = 'medicine interview'
 AND (EXISTS (SELECT 1 FROM public.staff_subjects ss WHERE ss.staff_id=st.id AND ss.subject_id=sub.id)
 OR EXISTS (SELECT 1 FROM public.classes_staff cs JOIN public.classes c ON c.id=cs.class_id
 WHERE c.deleted_at IS NULL AND cs.staff_id=st.id AND (cs.assigned_at <= now() AND (cs.unassigned_at IS NULL OR cs.unassigned_at > now())) AND c.subject_id=sub.id))) LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.tutor_ucat_replace_sessions_resources(p_assignments jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_staff_id UUID;
  v_ucat_subject_id UUID;
  v_assignments_elem JSONB;
  v_session_id UUID;
  v_resources JSONB;
  v_resource JSONB;
  v_idx INT;
  v_question_set_id UUID;
  v_ucat_mock_id UUID;
  v_question_stem_id UUID;
  v_learning_module_id UUID;
  v_allowed_sessions UUID[];
BEGIN
  IF NOT public.is_ucat_tutor() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;

  v_staff_id := public.current_tutor_id();
  SELECT id INTO v_ucat_subject_id FROM public.subjects WHERE name = 'UCAT' LIMIT 1;

  SELECT ARRAY_AGG(s.id)
  INTO v_allowed_sessions
  FROM public.sessions s
  JOIN public.classes c ON c.id = s.class_id AND c.deleted_at IS NULL
  JOIN public.classes_staff cs ON cs.class_id = c.id AND (cs.assigned_at <= now() AND (cs.unassigned_at IS NULL OR cs.unassigned_at > now()))
  WHERE c.subject_id = v_ucat_subject_id
    AND cs.staff_id = v_staff_id;

  IF v_allowed_sessions IS NULL THEN
    v_allowed_sessions := ARRAY[]::UUID[];
  END IF;

  FOR v_assignments_elem IN SELECT * FROM jsonb_array_elements(COALESCE(p_assignments, '[]'::jsonb))
  LOOP
    v_session_id := (v_assignments_elem->>'session_id')::UUID;
    IF v_session_id IS NULL THEN
      CONTINUE;
    END IF;
    IF NOT (v_session_id = ANY(v_allowed_sessions)) THEN
      RAISE EXCEPTION 'forbidden: session not in your UCAT classes';
    END IF;

    DELETE FROM public.ucat_sessions_resources WHERE session_id = v_session_id;

    v_resources := v_assignments_elem->'resources';
    IF jsonb_typeof(v_resources) = 'array' THEN
      v_idx := 0;
      FOR v_resource IN SELECT * FROM jsonb_array_elements(v_resources)
      LOOP
        v_question_set_id := NULL;
        v_ucat_mock_id := NULL;
        v_question_stem_id := NULL;
        v_learning_module_id := NULL;

        IF (v_resource->>'resource_type') = 'set' AND (v_resource->>'resource_id') IS NOT NULL THEN
          v_question_set_id := (v_resource->>'resource_id')::UUID;
        ELSIF (v_resource->>'resource_type') = 'mock' AND (v_resource->>'resource_id') IS NOT NULL THEN
          v_ucat_mock_id := (v_resource->>'resource_id')::UUID;
        ELSIF (v_resource->>'resource_type') = 'stem' AND (v_resource->>'resource_id') IS NOT NULL THEN
          v_question_stem_id := (v_resource->>'resource_id')::UUID;
        ELSIF (v_resource->>'resource_type') = 'lesson' AND (v_resource->>'resource_id') IS NOT NULL THEN
          v_learning_module_id := (v_resource->>'resource_id')::UUID;
          IF NOT EXISTS (
            SELECT 1 FROM public.ucat_learning_modules lm
            WHERE lm.id = v_learning_module_id
              AND lm.kind = 'lesson'
              AND lm.deleted_at IS NULL
          ) THEN
            RAISE EXCEPTION 'invalid_learning_module_lesson';
          END IF;
        END IF;

        IF v_question_set_id IS NOT NULL
          OR v_ucat_mock_id IS NOT NULL
          OR v_question_stem_id IS NOT NULL
          OR v_learning_module_id IS NOT NULL
        THEN
          INSERT INTO public.ucat_sessions_resources (
            session_id,
            question_set_id,
            ucat_mock_id,
            question_stem_id,
            ucat_learning_module_id,
            index,
            created_by
          )
          VALUES (
            v_session_id,
            v_question_set_id,
            v_ucat_mock_id,
            v_question_stem_id,
            v_learning_module_id,
            COALESCE((v_resource->>'index')::INT, v_idx),
            v_staff_id
          );
        END IF;
        v_idx := v_idx + 1;
      END LOOP;
    END IF;
  END LOOP;
END;
$function$;

-- Resource, Workbook and published Files access follow the same effective Class interval.
CREATE OR REPLACE VIEW public.vstudent_online_subject_access
WITH (security_invoker = false)
AS
SELECT DISTINCT
  cs.student_id,
  c.subject_id,
  'class_enrollment'::TEXT AS access_source
FROM public.classes_students cs
JOIN public.classes c ON c.id = cs.class_id
WHERE cs.student_id = (SELECT public.current_student_id())
  AND cs.enrolled_at <= now()
  AND (cs.unenrolled_at IS NULL OR cs.unenrolled_at > now())

UNION

SELECT DISTINCT
  ss.student_id,
  ss.subject_id,
  'subscription'::TEXT AS access_source
FROM public.student_subscriptions ss
WHERE ss.student_id = (SELECT public.current_student_id())
  AND ss.status IN ('trialing', 'active', 'past_due')

UNION

SELECT DISTINCT
  m.student_id,
  m.subject_id,
  'manual'::TEXT AS access_source
FROM public.students_online_access_manual m
WHERE m.student_id = (SELECT public.current_student_id());

GRANT SELECT ON public.vstudent_online_subject_access TO authenticated;

COMMENT ON VIEW public.vstudent_online_subject_access IS
  'Per-subject resource access: class enrollment, subscription (trialing/active/past_due), or admin manual access.';

-- UCAT in-person reporting follows the same effective enrolment interval.
CREATE OR REPLACE FUNCTION public.can_current_tutor_view_ucat_student(
  p_student_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_ucat_tutor()
    AND EXISTS (
      SELECT 1
      FROM public.students s
      WHERE s.id = p_student_id
        AND s.user_id IS NOT NULL
        AND (
          s.ucat_signup_completed_at IS NOT NULL
          OR s.ucat_onboarding_completed_at IS NOT NULL
          OR EXISTS (
            SELECT 1
            FROM public.classes_students cs
            JOIN public.classes c ON c.id = cs.class_id
            JOIN public.subjects subject ON subject.id = c.subject_id
            WHERE cs.student_id = s.id
              AND cs.enrolled_at <= now()
              AND (cs.unenrolled_at IS NULL OR cs.unenrolled_at > now())
              AND subject.name = 'UCAT'
          )
          OR EXISTS (
            SELECT 1
            FROM public.student_subscriptions subscription
            JOIN public.subjects subject
              ON subject.id = subscription.subject_id
            WHERE subscription.student_id = s.id
              AND subject.name = 'UCAT'
              AND subscription.status IN ('trialing', 'active', 'past_due')
          )
          OR EXISTS (
            SELECT 1
            FROM public.student_question_attempts attempt
            WHERE attempt.student_id = s.id
              AND attempt.is_submitted = true
          )
          OR EXISTS (
            SELECT 1
            FROM public.student_question_set_attempts attempt
            WHERE attempt.student_id = s.id
          )
          OR EXISTS (
            SELECT 1
            FROM public.student_ucat_mock_attempts attempt
            WHERE attempt.student_id = s.id
          )
        )
    );
$$;
