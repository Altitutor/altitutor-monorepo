CREATE OR REPLACE VIEW public.vstudent_ucat_progress_series_daily_live
WITH (security_barrier = true)
AS
SELECT * FROM public.vstudent_ucat_progress_series_daily
UNION ALL
SELECT history.source, history.section_id,
  (coalesce(history.completed_at, history.attempted_at) AT TIME ZONE student.timezone)::date AS activity_date,
  count(*)::integer AS attempt_count,
  coalesce(sum(history.scaled_score), 0)::numeric AS scaled_score_sum,
  count(history.scaled_score)::integer AS scaled_score_count,
  coalesce(sum(history.score_points), 0)::numeric AS score_points_sum,
  coalesce(sum(history.total_points), 0)::numeric AS total_points_sum,
  coalesce(sum(history.time_taken_seconds), 0)::bigint AS time_taken_seconds_sum,
  count(history.time_taken_seconds)::integer AS time_taken_count,
  coalesce(sum(history.time_limit_seconds), 0)::bigint AS time_limit_seconds_sum,
  coalesce(sum(history.student_exam_speed * 100), 0)::numeric AS exam_speed_percent_sum,
  count(history.student_exam_speed)::integer AS exam_speed_count
FROM public.vstudent_ucat_progress_attempt_history_live history
JOIN public.vstudent_ucat_live_completed_attempts live ON live.id = history.id
JOIN public.students student ON student.user_id = (SELECT auth.uid())
WHERE NOT (SELECT public.is_ucat_student()) AND history.source IN ('set', 'practice', 'mock')
  AND history.completed_at IS NOT NULL
GROUP BY history.source, history.section_id, 3;

REVOKE ALL ON public.vstudent_ucat_progress_series_daily_live FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vstudent_ucat_progress_series_daily_live TO authenticated, service_role;
