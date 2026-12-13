BEGIN;
SET LOCAL TIME ZONE 'Australia/Adelaide';
SELECT plan(18);

CREATE TEMP TABLE chosen_lesson AS
SELECT id
FROM public.ucat_learning_modules
WHERE kind = 'lesson' AND deleted_at IS NULL
ORDER BY id
LIMIT 1;

DELETE FROM public.ucat_student_learning_module_progress
WHERE student_id = '10000000-0000-0000-0000-000000000002'
  AND learning_module_id = (SELECT id FROM chosen_lesson);
DELETE FROM public.ucat_student_study_plan_generations
WHERE student_id = '10000000-0000-0000-0000-000000000002';

INSERT INTO public.ucat_student_study_plan_generations (
  id, student_id, profile_id, reason, planning_date, starts_on, ends_on
)
SELECT
  'eb000000-0000-4000-8000-000000000001',
  profile.student_id,
  profile.id,
  'weekly',
  current_date + 60,
  current_date,
  current_date + 21
FROM public.ucat_student_study_plan_profiles profile
WHERE profile.student_id = '10000000-0000-0000-0000-000000000002';

INSERT INTO public.ucat_student_study_plan_tasks (
  id, generation_id, student_id, scheduled_date, sort_order, task_type,
  status, title, estimated_minutes, learning_module_id
) VALUES
  (
    'ec000000-0000-4000-8000-000000000001',
    'eb000000-0000-4000-8000-000000000001',
    '10000000-0000-0000-0000-000000000002',
    current_date, 0, 'learn', 'planned', 'Owned module', 10,
    (SELECT id FROM chosen_lesson)
  );

INSERT INTO public.ucat_student_study_plan_tasks (
  id, generation_id, student_id, scheduled_date, sort_order, task_type,
  status, title, estimated_minutes, learning_module_id
)
SELECT
  'ec000000-0000-4000-8000-000000000002',
  'eb000000-0000-4000-8000-000000000001',
  '10000000-0000-0000-0000-000000000002',
  current_date + 7, 0, 'learn', 'planned', 'Future copy', 10, id
FROM chosen_lesson;

SELECT is(
  public.start_ucat_learning_module(
    '10000000-0000-0000-0000-000000000002',
    (SELECT id FROM chosen_lesson),
    'ec000000-0000-4000-8000-000000000001'
  ) ->> 'status',
  'started',
  'a Study-plan learning launch starts successfully'
);
SELECT is(
  (
    SELECT study_plan_task_id
    FROM public.ucat_student_learning_module_progress
    WHERE student_id = '10000000-0000-0000-0000-000000000002'
      AND learning_module_id = (SELECT id FROM chosen_lesson)
  ),
  'ec000000-0000-4000-8000-000000000001'::UUID,
  'learning progress is owned by the explicitly launched task'
);
SELECT is(
  (
    SELECT status
    FROM public.ucat_student_study_plan_tasks
    WHERE id = 'ec000000-0000-4000-8000-000000000001'
  ),
  'in_progress',
  'starting durable Learning progress activates its Study-plan task'
);

SELECT public.start_ucat_learning_module(
  '10000000-0000-0000-0000-000000000002',
  (SELECT id FROM chosen_lesson),
  NULL
);
SELECT is(
  (
    SELECT study_plan_task_id
    FROM public.ucat_student_learning_module_progress
    WHERE student_id = '10000000-0000-0000-0000-000000000002'
      AND learning_module_id = (SELECT id FROM chosen_lesson)
  ),
  'ec000000-0000-4000-8000-000000000001'::UUID,
  'independent Learn access cannot erase explicit task ownership'
);
SELECT throws_ok(
  $$SELECT public.start_ucat_learning_module(
    '10000000-0000-0000-0000-000000000002',
    (SELECT id FROM chosen_lesson),
    'ec000000-0000-4000-8000-000000000002'
  )$$,
  '22023',
  'invalid_study_plan_learning_task',
  'a second untouched future copy cannot steal learning ownership'
);

SELECT ok(
  public.discard_ucat_study_plan_task(
    '10000000-0000-0000-0000-000000000002',
    'ec000000-0000-4000-8000-000000000001'
  ),
  'discarding active Learning skips only the current task'
);
SELECT is(
  public.start_ucat_learning_module(
    '10000000-0000-0000-0000-000000000002',
    (SELECT id FROM chosen_lesson),
    'ec000000-0000-4000-8000-000000000002'
  ) ->> 'status',
  'started',
  'a skipped Learning task does not blacklist the module from a future task'
);
SELECT is(
  (
    SELECT study_plan_task_id
    FROM public.ucat_student_learning_module_progress
    WHERE student_id = '10000000-0000-0000-0000-000000000002'
      AND learning_module_id = (SELECT id FROM chosen_lesson)
  ),
  'ec000000-0000-4000-8000-000000000002'::UUID,
  'the future task can claim the existing module progress'
);

UPDATE public.ucat_student_study_plan_tasks
SET status = 'planned', started_at = NULL, skipped_at = NULL,
    skipped_reason = NULL
WHERE id IN (
  'ec000000-0000-4000-8000-000000000001',
  'ec000000-0000-4000-8000-000000000002'
);

UPDATE public.ucat_student_learning_module_progress
SET study_plan_task_id = NULL
WHERE student_id = '10000000-0000-0000-0000-000000000002'
  AND learning_module_id = (SELECT id FROM chosen_lesson);

SELECT ok(
  public.claim_ucat_study_plan_learning_ownership(
    '10000000-0000-0000-0000-000000000002',
    (
      SELECT id
      FROM public.ucat_student_learning_module_progress
      WHERE student_id = '10000000-0000-0000-0000-000000000002'
        AND learning_module_id = (SELECT id FROM chosen_lesson)
    ),
    'ec000000-0000-4000-8000-000000000001'
  ),
  'reconciliation atomically claims an active learning task'
);

UPDATE public.ucat_student_learning_module_progress
SET study_plan_task_id = NULL
WHERE student_id = '10000000-0000-0000-0000-000000000002'
  AND learning_module_id = (SELECT id FROM chosen_lesson);

SELECT is(
  public.claim_ucat_study_plan_learning_ownership(
    '10000000-0000-0000-0000-000000000002',
    (
      SELECT id
      FROM public.ucat_student_learning_module_progress
      WHERE student_id = '10000000-0000-0000-0000-000000000002'
        AND learning_module_id = (SELECT id FROM chosen_lesson)
    ),
    'ec000000-0000-4000-8000-000000000099'
  ),
  FALSE,
  'reconciliation ignores a task that was replaced before ownership was claimed'
);

SELECT public.start_ucat_learning_module(
  '10000000-0000-0000-0000-000000000002',
  (SELECT id FROM chosen_lesson),
  'ec000000-0000-4000-8000-000000000001'
);

UPDATE public.ucat_student_learning_module_progress
SET completion_percent = 50
WHERE student_id = '10000000-0000-0000-0000-000000000002'
  AND learning_module_id = (SELECT id FROM chosen_lesson);

UPDATE public.ucat_student_study_plan_generations
SET superseded_at = now()
WHERE id = 'eb000000-0000-4000-8000-000000000001';

CREATE TEMP TABLE progress_before_catalog_revisit AS
SELECT to_jsonb(progress) AS snapshot
FROM public.ucat_student_learning_module_progress progress
WHERE student_id = '10000000-0000-0000-0000-000000000002'
  AND learning_module_id = (SELECT id FROM chosen_lesson);

CREATE TEMP TABLE task_before_catalog_revisit AS
SELECT to_jsonb(task) AS snapshot
FROM public.ucat_student_study_plan_tasks task
WHERE id = 'ec000000-0000-4000-8000-000000000001';

SELECT is(
  public.start_ucat_learning_module(
    '10000000-0000-0000-0000-000000000002',
    (SELECT id FROM chosen_lesson),
    NULL
  ),
  '{"status":"started","created":false}'::JSONB,
  'Learn resumes incomplete progress from a superseded generation'
);

SELECT is(
  (SELECT to_jsonb(progress) FROM public.ucat_student_learning_module_progress progress
   WHERE student_id = '10000000-0000-0000-0000-000000000002'
     AND learning_module_id = (SELECT id FROM chosen_lesson)),
  (SELECT snapshot FROM progress_before_catalog_revisit),
  'the independent resume preserves saved progress and historical task ownership'
);

SELECT is(
  (SELECT to_jsonb(task) FROM public.ucat_student_study_plan_tasks task
   WHERE id = 'ec000000-0000-4000-8000-000000000001'),
  (SELECT snapshot FROM task_before_catalog_revisit),
  'the independent resume leaves the historical task unchanged'
);

SELECT throws_ok(
  $$SELECT public.start_ucat_learning_module(
    '10000000-0000-0000-0000-000000000002',
    (SELECT id FROM chosen_lesson),
    'ec000000-0000-4000-8000-000000000001'
  )$$,
  '22023',
  'invalid_study_plan_learning_task',
  'explicit launches from the superseded generation remain rejected'
);

DELETE FROM public.ucat_student_study_plan_generations
WHERE student_id = '10000000-0000-0000-0000-000000000003';
UPDATE public.ucat_student_study_plan_profiles
SET study_plan_enabled = TRUE,
    setup_completed_at = clock_timestamp(),
    last_authenticated_visit_at = clock_timestamp(),
    next_weekly_replan_on = current_date + 7
WHERE student_id = '10000000-0000-0000-0000-000000000003';

INSERT INTO public.ucat_student_study_plan_generations (
  id, student_id, profile_id, reason, planning_date, starts_on, ends_on
)
SELECT
  'eb000000-0000-4000-8000-000000000009',
  profile.student_id,
  profile.id,
  'weekly',
  current_date + 60,
  current_date - 1,
  current_date + 21
FROM public.ucat_student_study_plan_profiles profile
WHERE profile.student_id = '10000000-0000-0000-0000-000000000003';

INSERT INTO public.ucat_student_study_plan_tasks (
  id, generation_id, student_id, scheduled_date, sort_order, task_type,
  status, title, estimated_minutes, section_id, target_units
)
SELECT
  task.id,
  'eb000000-0000-4000-8000-000000000009',
  '10000000-0000-0000-0000-000000000003',
  task.scheduled_date,
  0,
  'practice',
  'planned',
  task.title,
  15,
  section.id,
  10
FROM (VALUES
  ('ec000000-0000-4000-8000-000000000009'::UUID, current_date - 1, 'Carry-over'),
  ('ec000000-0000-4000-8000-000000000010'::UUID, current_date, 'Today')
) task(id, scheduled_date, title)
CROSS JOIN LATERAL (
  SELECT id FROM public.ucat_sections ORDER BY section_number LIMIT 1
) section;

UPDATE public.ucat_student_study_plan_tasks
SET status = 'in_progress', started_at = now()
WHERE id = 'ec000000-0000-4000-8000-000000000009';

INSERT INTO public.ucat_student_study_plan_tasks (
  id, generation_id, student_id, scheduled_date, sort_order, task_type,
  status, title, estimated_minutes, section_id, target_units
)
SELECT
  'ec000000-0000-4000-8000-000000000011',
  'eb000000-0000-4000-8000-000000000009',
  '10000000-0000-0000-0000-000000000003',
  current_date - 1, 1, 'practice', 'planned', 'Unattempted', 15, section.id, 10
FROM public.ucat_sections section
ORDER BY section.section_number
LIMIT 1;

SELECT is(
  public.rollover_ucat_study_plan_for_student(
    '10000000-0000-0000-0000-000000000003'
  ),
  2,
  'rollover skips earlier unattempted work when a real planned day begins'
);
SELECT is(
  (SELECT status FROM public.ucat_student_study_plan_tasks
   WHERE id = 'ec000000-0000-4000-8000-000000000009'),
  'skipped',
  'rollover does not protect an in_progress label without resumable work'
);
SELECT is(
  (
    SELECT skipped_reason
    FROM public.ucat_student_study_plan_tasks
    WHERE id = 'ec000000-0000-4000-8000-000000000009'
  ),
  'rollover',
  'rollover records an auditable skip reason'
);
SELECT is(
  (
    SELECT debt_units
    FROM public.ucat_student_study_plan_exposure_debts
    WHERE student_id = '10000000-0000-0000-0000-000000000003'
  ),
  20::NUMERIC,
  'missed required Practice records bounded exposure debt'
);

SELECT * FROM finish();
ROLLBACK;
