CREATE VIEW public.vstudent_ucat_live_progress_contributions
WITH (security_barrier = true)
AS
WITH eligible AS (
  SELECT answer.id, answer.question_id, answer.score, answer.attempted_at,
    coalesce(question.answer_scheme, (answer.content_snapshot #>> '{question,answerScheme}')::public.ucat_answer_scheme) AS answer_scheme,
    coalesce(stem.id, (answer.content_snapshot #>> '{stem,id}')::uuid) AS stem_id,
    coalesce(stem.question_stem_category_id, (answer.content_snapshot #>> '{stem,categoryId}')::uuid) AS category_id,
    coalesce(stem.section_id, (answer.content_snapshot #>> '{stem,sectionId}')::uuid) AS section_id,
    coalesce((SELECT public.is_ucat_student()) AND question.id IS NOT NULL AND question.deleted_at IS NULL
      AND stem.id IS NOT NULL AND stem.deleted_at IS NULL AND stem.status = 'published'
      AND EXISTS (SELECT 1 FROM public.vstudent_ucat_accessible_question_stems accessible WHERE accessible.id = stem.id), false) AS included_global,
    coalesce(question.id IS NOT NULL AND question.deleted_at IS NULL AND stem.id IS NOT NULL
      AND stem.deleted_at IS NULL AND stem.status = 'published' AND stem.access_scope = 'public', false) AS included_online_section
  FROM public.student_question_attempts answer
  JOIN public.students student ON student.id = answer.student_id
  LEFT JOIN public.student_question_set_attempts set_attempt ON set_attempt.id = answer.student_question_set_attempt_id
  LEFT JOIN public.student_practice_sessions practice ON practice.id = answer.student_practice_session_id
  LEFT JOIN public.ucat_questions question ON question.id = answer.question_id
  LEFT JOIN public.question_stems stem ON stem.id = question.question_stem_id
  WHERE student.user_id = (SELECT auth.uid()) AND answer.is_submitted AND (
    (set_attempt.student_id = student.id AND set_attempt.live_session_id IS NOT NULL
      AND set_attempt.completed_at IS NOT NULL AND set_attempt.discarded_at IS NULL AND set_attempt.expired_at IS NULL)
    OR (practice.student_id = student.id AND practice.live_session_id IS NOT NULL
      AND practice.completed_at IS NOT NULL AND practice.discarded_at IS NULL AND practice.expired_at IS NULL)
  )
), ranked AS (
  SELECT eligible.*, row_number() OVER (PARTITION BY question_id ORDER BY score DESC NULLS LAST, attempted_at DESC, id DESC) AS question_rank
  FROM eligible
), best AS (
  SELECT ranked.*, row_number() OVER (PARTITION BY section_id, stem_id ORDER BY question_id) AS stem_question_rank
  FROM ranked WHERE question_rank = 1
)
SELECT section_id, category_id, included_global, included_online_section,
  coalesce(sum(CASE WHEN answer_scheme = 'situational_judgement_most_least' THEN score / 8 ELSE score END), 0) AS correct_score,
  sum(CASE WHEN answer_scheme = 'decision_making_binary_placement' THEN CASE WHEN stem_question_rank = 1 THEN 2 ELSE 0 END ELSE 1 END)::integer AS max_score
FROM best GROUP BY section_id, category_id, included_global, included_online_section;

REVOKE ALL ON public.vstudent_ucat_live_progress_contributions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vstudent_ucat_live_progress_contributions TO authenticated, service_role;

CREATE VIEW public.vstudent_ucat_live_progress_additions WITH (security_barrier = true) AS
SELECT section_id, category_id, sum(correct_score) AS correct_score, sum(max_score)::integer AS max_score
FROM public.vstudent_ucat_live_progress_contributions WHERE NOT included_global
GROUP BY section_id, category_id;
REVOKE ALL ON public.vstudent_ucat_live_progress_additions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vstudent_ucat_live_progress_additions TO authenticated, service_role;

ALTER FUNCTION public.get_student_ucat_progress_summary() RENAME TO get_student_ucat_progress_summary_nonlive;

CREATE FUNCTION public.get_student_ucat_progress_summary()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_base jsonb;
BEGIN
  v_base := public.get_student_ucat_progress_summary_nonlive();
  IF NOT EXISTS (SELECT 1 FROM public.vstudent_ucat_live_completed_attempts) THEN
    RETURN v_base;
  END IF;
  RETURN (
    WITH original AS (
      SELECT (item->>'sectionId')::uuid AS section_id, item
      FROM jsonb_array_elements(coalesce(v_base->'sectionProgress', '[]'::jsonb)) item
    ), totals AS (
      SELECT section.id, section.name, section.section_number, original.item,
        coalesce((original.item->>'correctScore')::numeric, 0) + coalesce(addition.correct_score, 0) AS correct_score,
        coalesce((original.item->>'maxScore')::integer, 0) + coalesce(addition.max_score, 0) AS max_score
      FROM public.ucat_sections section
      LEFT JOIN original ON original.section_id = section.id
      LEFT JOIN (SELECT section_id, sum(correct_score) AS correct_score, sum(max_score)::integer AS max_score
        FROM public.vstudent_ucat_live_progress_additions GROUP BY section_id) addition ON addition.section_id = section.id
    )
    SELECT jsonb_build_object('sectionProgress', coalesce(jsonb_agg(jsonb_build_object(
      'sectionId', id, 'sectionName', coalesce(name, 'Unknown'), 'sectionNumber', coalesce(section_number, 0),
      'correctScore', correct_score, 'maxScore', max_score,
      'percentage', CASE WHEN max_score > 0 THEN round(correct_score / max_score * 100)::integer ELSE 0 END,
      'totalPublicQuestions', item->'totalPublicQuestions'
    ) ORDER BY section_number), '[]'::jsonb)) FROM totals
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_student_ucat_progress_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_ucat_progress_summary() TO authenticated;
