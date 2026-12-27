ALTER TABLE public.ucat_live_legacy_session_archive ADD COLUMN converted_at timestamptz;

-- Convert scheduled sessions while keeping the legacy rows referenced by saved
-- session resource preferences and completions.
CREATE FUNCTION public.ucat_live_convert_future_legacy_sessions(p_cutover timestamptz)
RETURNS integer
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  target record;
  converted_count integer := 0;
BEGIN
  FOR target IN
    SELECT session.id
    FROM public.ucat_live_legacy_session_archive archive
    JOIN public.sessions session ON session.id = archive.session_id
    WHERE archive.converted_at IS NULL
      AND session.status = 'ACTIVE'
      AND session.calendar_tombstone_until IS NULL
      AND session.start_at >= p_cutover
      AND NOT EXISTS (
        SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = session.id
      )
    ORDER BY session.id
    FOR UPDATE OF session, archive
  LOOP
    -- A tutor may have started the room while the conversion waited for its lock.
    IF EXISTS (SELECT 1 FROM public.ucat_live_sessions live WHERE live.session_id = target.id) THEN
      CONTINUE;
    END IF;

    INSERT INTO public.ucat_live_session_attachments (session_id, position, resource_kind, resource_id)
    SELECT target.id,
      (SELECT coalesce(max(position), -1) FROM public.ucat_live_session_attachments WHERE session_id = target.id)
        + row_number() OVER (ORDER BY resource.index, resource.created_at, resource.id),
      placement.kind, placement.id
    FROM public.ucat_sessions_resources resource
    CROSS JOIN LATERAL (
      VALUES
        ('set', resource.question_set_id),
        ('mock', resource.ucat_mock_id),
        ('stem', resource.question_stem_id),
        ('learning-module', resource.ucat_learning_module_id)
    ) placement(kind, id)
    WHERE resource.session_id = target.id
      AND placement.id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.ucat_live_session_attachments existing
        WHERE existing.session_id = target.id
          AND existing.resource_kind = placement.kind
          AND existing.resource_id = placement.id
      );

    UPDATE public.ucat_live_legacy_session_archive
    SET converted_at = p_cutover WHERE session_id = target.id;
    converted_count := converted_count + 1;
  END LOOP;

  RETURN converted_count;
END;
$$;
REVOKE ALL ON FUNCTION public.ucat_live_convert_future_legacy_sessions(timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

SELECT public.ucat_live_convert_future_legacy_sessions(now());

CREATE OR REPLACE VIEW public.vstudent_ucat_live_legacy_session_archive
WITH (security_invoker = false, security_barrier = true) AS
SELECT archive.session_id
FROM public.ucat_live_legacy_session_archive archive
JOIN public.vstudent_operational_sessions session ON session.session_id = archive.session_id
WHERE archive.converted_at IS NULL;

CREATE OR REPLACE VIEW public.vstudent_ucat_sessions_resources
WITH (security_invoker = false) AS
SELECT resource.id, resource.session_id, resource.question_set_id, resource.ucat_mock_id,
  resource.question_stem_id, resource.ucat_learning_module_id, resource.index,
  resource.created_by, resource.created_at
FROM public.ucat_sessions_resources resource
JOIN public.sessions session ON session.id = resource.session_id
JOIN public.classes class ON class.id = session.class_id
JOIN public.classes_students enrolment ON enrolment.class_id = class.id
WHERE (SELECT public.is_ucat_student())
  AND enrolment.student_id = (SELECT public.current_student_id())
  AND enrolment.unenrolled_at IS NULL
  AND class.subject_id = (SELECT public.get_ucat_subject_id())
  AND NOT EXISTS (
    SELECT 1 FROM public.ucat_live_legacy_session_archive archive
    WHERE archive.session_id = session.id AND archive.converted_at IS NOT NULL
  );

CREATE OR REPLACE VIEW public.vstudent_ucat_accessible_session_resources
WITH (security_invoker = false) AS
SELECT resource.id, resource.session_id, resource.question_set_id, resource.ucat_mock_id,
  resource.question_stem_id, resource.ucat_learning_module_id
FROM public.vstudent_ucat_access_context context
JOIN public.classes_students enrolment
  ON enrolment.student_id = context.student_id AND enrolment.unenrolled_at IS NULL
JOIN public.classes class ON class.id = enrolment.class_id AND class.subject_id = context.ucat_subject_id
JOIN public.sessions session ON session.class_id = class.id
JOIN public.ucat_sessions_resources resource ON resource.session_id = session.id
WHERE NOT EXISTS (
  SELECT 1 FROM public.ucat_live_legacy_session_archive archive
  WHERE archive.session_id = session.id AND archive.converted_at IS NOT NULL
);

CREATE OR REPLACE FUNCTION public.student_has_in_person_ucat_session_resource(
  p_student_id UUID,
  p_resource_type TEXT,
  p_resource_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p_resource_id IS NOT NULL
    AND p_resource_type IN (
      'question', 'question_stem', 'question_set', 'mock',
      'learning_module', 'skill_trainer'
    )
    AND EXISTS (
      SELECT 1
      FROM public.classes_students enrollment
      JOIN public.classes class ON class.id = enrollment.class_id
      JOIN public.sessions session ON session.class_id = class.id
      JOIN public.ucat_sessions_resources resource ON resource.session_id = session.id
      WHERE enrollment.student_id = p_student_id
        AND enrollment.unenrolled_at IS NULL
        AND class.subject_id = public.get_ucat_subject_id()
        AND NOT EXISTS (
          SELECT 1 FROM public.ucat_live_legacy_session_archive archive
          WHERE archive.session_id = session.id AND archive.converted_at IS NOT NULL
        )
        AND CASE p_resource_type
          WHEN 'mock' THEN resource.ucat_mock_id = p_resource_id
          WHEN 'question_set' THEN
            resource.question_set_id = p_resource_id
            OR EXISTS (
              SELECT 1 FROM public.question_sets component
              WHERE component.mock_id = resource.ucat_mock_id
                AND component.id = p_resource_id
                AND component.deleted_at IS NULL
            )
          WHEN 'question_stem' THEN
            resource.question_stem_id = p_resource_id
            OR EXISTS (
              SELECT 1 FROM public.question_stems_question_sets member
              WHERE member.question_set_id = resource.question_set_id
                AND member.question_stem_id = p_resource_id
            )
            OR EXISTS (
              SELECT 1
              FROM public.question_sets component
              JOIN public.question_stems_question_sets member
                ON member.question_set_id = component.id
              WHERE component.mock_id = resource.ucat_mock_id
                AND component.deleted_at IS NULL
                AND member.question_stem_id = p_resource_id
            )
            OR EXISTS (
              SELECT 1
              FROM public.ucat_learning_module_blocks block
              LEFT JOIN public.ucat_questions question ON question.id = block.question_id
              WHERE block.learning_module_id = resource.ucat_learning_module_id
                AND block.deleted_at IS NULL
                AND (block.question_stem_id = p_resource_id
                  OR question.question_stem_id = p_resource_id)
            )
          WHEN 'question' THEN EXISTS (
            SELECT 1
            FROM public.ucat_questions question
            WHERE question.id = p_resource_id
              AND question.deleted_at IS NULL
              AND (
                question.question_stem_id = resource.question_stem_id
                OR EXISTS (
                  SELECT 1 FROM public.question_stems_question_sets member
                  WHERE member.question_set_id = resource.question_set_id
                    AND member.question_stem_id = question.question_stem_id
                )
                OR EXISTS (
                  SELECT 1
                  FROM public.question_sets component
                  JOIN public.question_stems_question_sets member
                    ON member.question_set_id = component.id
                  WHERE component.mock_id = resource.ucat_mock_id
                    AND component.deleted_at IS NULL
                    AND member.question_stem_id = question.question_stem_id
                )
                OR EXISTS (
                  SELECT 1
                  FROM public.ucat_learning_module_blocks block
                  LEFT JOIN public.ucat_questions block_question ON block_question.id = block.question_id
                  WHERE block.learning_module_id = resource.ucat_learning_module_id
                    AND block.deleted_at IS NULL
                    AND (block.question_id = question.id
                      OR block.question_stem_id = question.question_stem_id
                      OR block_question.question_stem_id = question.question_stem_id)
                )
              )
          )
          WHEN 'learning_module' THEN resource.ucat_learning_module_id = p_resource_id
          WHEN 'skill_trainer' THEN EXISTS (
            SELECT 1 FROM public.ucat_learning_module_blocks block
            WHERE block.learning_module_id = resource.ucat_learning_module_id
              AND block.skill_trainer_id = p_resource_id
              AND block.deleted_at IS NULL
          )
          ELSE FALSE
        END
    );
$$;
