CREATE VIEW public.vstudent_ucat_session_lifecycle
WITH (security_invoker = false, security_barrier = true)
AS
SELECT session.id AS session_id, live.started_at, live.ended_at
FROM public.sessions session
JOIN public.subjects subject ON subject.id = session.subject_id
JOIN public.sessions_students assignment ON assignment.session_id = session.id
JOIN public.students student ON student.id = assignment.student_id
LEFT JOIN public.ucat_live_sessions live ON live.session_id = session.id
WHERE student.user_id = (SELECT auth.uid())
  AND session.status = 'ACTIVE'
  AND session.calendar_tombstone_until IS NULL
  AND subject.name = 'UCAT';

REVOKE ALL ON public.vstudent_ucat_session_lifecycle FROM PUBLIC, anon;
GRANT SELECT ON public.vstudent_ucat_session_lifecycle TO authenticated;
