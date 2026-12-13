BEGIN;

-- A production cutover can immediately release messages queued during the
-- outage. Preserve that backlog for operator review before first activation.
SELECT NOT :'allow_overdue'::boolean
  AND NOT EXISTS (
    SELECT 1 FROM cron.job
    WHERE jobname = 'dispatch-scheduled-admin-texts' AND active
      AND command = 'SELECT private.dispatch_scheduled_admin_texts()'
  )
  AND EXISTS (
    SELECT 1 FROM public.messages WHERE status = 'SCHEDULED' AND scheduled_at <= now()
  ) AS hold_dispatch
\gset

\if :hold_dispatch
SELECT cron.alter_job(jobid, active := false)
FROM cron.job
WHERE jobname = 'dispatch-scheduled-admin-texts' AND active;
\warn Scheduled text dispatcher paused. Review the overdue messages before enabling it.
\else
SELECT cron.schedule(
  'dispatch-scheduled-admin-texts',
  '* * * * *',
  'SELECT private.dispatch_scheduled_admin_texts()'
) AS dispatcher_job_id
\gset
-- Rescheduling a named pg_cron job preserves its previous active state.
SELECT cron.alter_job(:'dispatcher_job_id'::bigint, active := true);
\endif

COMMIT;
