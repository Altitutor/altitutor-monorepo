ALTER FUNCTION public.get_student_ucat_section_progress_summary(integer)
  RENAME TO get_student_ucat_section_progress_summary_with_live_fallback;

CREATE FUNCTION public.get_student_ucat_section_progress_summary(p_section_number integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_base jsonb;
  v_section_id uuid;
  v_correct numeric;
  v_max integer;
  v_categories jsonb;
  v_has_in_person boolean;
BEGIN
  v_base := public.get_student_ucat_section_progress_summary_entitled(p_section_number);
  IF v_base IS NULL THEN
    RETURN public.get_student_ucat_section_progress_summary_with_live_fallback(p_section_number);
  END IF;
  v_section_id := (v_base #>> '{section,sectionId}')::uuid;
  SELECT EXISTS (
    SELECT 1 FROM public.classes_students enrollment
    JOIN public.classes class ON class.id = enrollment.class_id
    JOIN public.subjects subject ON subject.id = class.subject_id AND subject.name = 'UCAT'
    JOIN public.students student ON student.id = enrollment.student_id
    WHERE student.user_id = (SELECT auth.uid()) AND enrollment.unenrolled_at IS NULL
  ) INTO v_has_in_person;
  SELECT coalesce(sum(correct_score), 0), coalesce(sum(max_score), 0)::integer
  INTO v_correct, v_max FROM public.vstudent_ucat_live_progress_contributions
  WHERE section_id = v_section_id AND CASE WHEN v_has_in_person THEN NOT included_global ELSE NOT included_online_section END;
  IF v_max = 0 THEN RETURN v_base; END IF;

  WITH original AS (
    SELECT item->>'categoryId' AS category_id, item
    FROM jsonb_array_elements(coalesce(v_base->'categoryProgress', '[]'::jsonb)) item
  ), additions AS (
    SELECT coalesce(category_id::text, '__uncategorized__') AS category_id,
      sum(correct_score) AS correct_score, sum(max_score)::integer AS max_score
    FROM public.vstudent_ucat_live_progress_contributions
    WHERE section_id = v_section_id AND CASE WHEN v_has_in_person THEN NOT included_global ELSE NOT included_online_section END
    GROUP BY category_id
  ), combined AS (
    SELECT coalesce(original.category_id, additions.category_id) AS category_id,
      original.item, category.name,
      coalesce((original.item->>'correctScore')::numeric, 0) + coalesce(additions.correct_score, 0) AS correct_score,
      coalesce((original.item->>'maxScore')::integer, 0) + coalesce(additions.max_score, 0) AS max_score
    FROM original FULL JOIN additions USING (category_id)
    LEFT JOIN public.question_stem_categories category ON category.id::text = additions.category_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'categoryId', category_id, 'categoryName', coalesce(item->>'categoryName', name, 'Uncategorized'),
    'correctScore', correct_score, 'maxScore', max_score,
    'percentage', CASE WHEN max_score > 0 THEN round(correct_score / max_score * 100)::integer ELSE 0 END,
    'totalPublicQuestions', item->'totalPublicQuestions'
  ) ORDER BY coalesce(item->>'categoryName', name, 'Uncategorized')), '[]'::jsonb)
  INTO v_categories FROM combined;

  v_correct := v_correct + coalesce((v_base #>> '{section,correctScore}')::numeric, 0);
  v_max := v_max + coalesce((v_base #>> '{section,maxScore}')::integer, 0);
  v_base := jsonb_set(v_base, '{section,correctScore}', to_jsonb(v_correct));
  v_base := jsonb_set(v_base, '{section,maxScore}', to_jsonb(v_max));
  v_base := jsonb_set(v_base, '{section,percentage}', to_jsonb(CASE WHEN v_max > 0 THEN round(v_correct / v_max * 100)::integer ELSE 0 END));
  RETURN jsonb_set(v_base, '{categoryProgress}', v_categories);
END;
$$;
REVOKE ALL ON FUNCTION public.get_student_ucat_section_progress_summary(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_ucat_section_progress_summary(integer) TO authenticated;
