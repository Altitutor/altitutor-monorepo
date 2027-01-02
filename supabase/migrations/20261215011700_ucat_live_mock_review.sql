CREATE VIEW public.vstudent_ucat_live_mock_reviews WITH (security_barrier = true) AS
SELECT attempt.id, attempt.ucat_mock_id, attempt.attempted_at, attempt.completed_at, attempt.score_points,
  attempt.total_points, attempt.scaled_score, attempt.time_taken, attempt.mock_time_limit_seconds,
  attempt.mock_time_limit_at_exam_speed_seconds, attempt.student_mock_speed, attempt.content_snapshot
FROM public.student_ucat_mock_attempts attempt
JOIN public.students student ON student.id = attempt.student_id
WHERE student.user_id = (SELECT auth.uid()) AND attempt.live_session_id IS NOT NULL AND attempt.completed_at IS NOT NULL
  AND attempt.discarded_at IS NULL AND attempt.expired_at IS NULL;

CREATE VIEW public.vstudent_ucat_live_mock_set_reviews WITH (security_barrier = true) AS
SELECT child.id, child.question_set_id, child.student_ucat_mock_attempt_id, child.score_points, child.total_points,
  child.scaled_score, child.content_snapshot
FROM public.student_question_set_attempts child
JOIN public.student_ucat_mock_attempts parent ON parent.id = child.student_ucat_mock_attempt_id AND parent.student_id = child.student_id
JOIN public.students student ON student.id = parent.student_id
WHERE student.user_id = (SELECT auth.uid()) AND parent.live_session_id IS NOT NULL AND parent.completed_at IS NOT NULL
  AND parent.discarded_at IS NULL AND parent.expired_at IS NULL AND child.completed_at IS NOT NULL
  AND child.discarded_at IS NULL AND child.expired_at IS NULL;

REVOKE ALL ON public.vstudent_ucat_live_mock_reviews, public.vstudent_ucat_live_mock_set_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vstudent_ucat_live_mock_reviews, public.vstudent_ucat_live_mock_set_reviews TO authenticated, service_role;
