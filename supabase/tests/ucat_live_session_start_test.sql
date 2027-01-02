BEGIN;

SELECT no_plan();

CREATE TEMP TABLE created_online_session AS
SELECT public.ucat_live_create_online_session('00000000-0000-0000-0000-000000000010', 'UCAT workshop', '2026-12-18 09:00:00+00', 90) AS id;
SELECT ok(EXISTS (SELECT 1 FROM public.sessions session JOIN public.ucat_live_session_delivery delivery ON delivery.session_id = session.id
  JOIN public.sessions_staff assignment ON assignment.session_id = session.id
  WHERE session.id = (SELECT id FROM created_online_session) AND session.long_name = 'UCAT workshop'
    AND session.start_at = '2026-12-18 09:00:00+00'::timestamptz AND session.end_at = '2026-12-18 10:30:00+00'::timestamptz
    AND session.class_id IS NULL AND delivery.online AND assignment.staff_id = '00000000-0000-0000-0000-000000000010'),
  'DEV-598: a tutor creates a standalone online session assigned to them');
UPDATE public.sessions SET start_at = '2026-12-18 09:15:00+00' WHERE id = (SELECT id FROM created_online_session);
SELECT is((SELECT long_name FROM public.sessions WHERE id = (SELECT id FROM created_online_session)), 'UCAT workshop', 'DEV-598: schedule edits preserve the standalone session name');
SELECT is((SELECT count(*) FROM public.sessions_students WHERE session_id = (SELECT id FROM created_online_session)), 0::bigint, 'DEV-598: creating a session does not add students to its AdminWeb-managed roster');
SELECT is((SELECT count(*) FROM public.ucat_live_sessions WHERE session_id = (SELECT id FROM created_online_session)), 0::bigint, 'DEV-598: scheduling an online session does not start teaching');
SELECT throws_ok($$SELECT public.ucat_live_create_online_session('10000000-0000-0000-0000-000000000001', 'UCAT workshop', '2026-12-18 09:00:00+00', 90)$$, '42501', 'Not an active tutor', 'DEV-598: a student cannot create a tutor session');
SELECT throws_ok($$SELECT public.ucat_live_create_online_session('00000000-0000-0000-0000-000000000010', 'UCAT workshop', '2026-12-18 09:00:00+00', 181)$$, '22023', 'Invalid online session details', 'DEV-598: the online session duration is limited to 15–180 minutes');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_create_online_session(uuid,text,timestamptz,integer)', 'EXECUTE'), 'DEV-598: browsers cannot bypass the online-session creation route');

INSERT INTO public.ucat_skill_trainer_items (id, skill_trainer_id, content, is_active, approval_status)
VALUES
  ('b1000001-0000-4000-8000-000000000011', 'a1000001-0000-4000-8000-000000000001',
   '{"passage":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"The hospital opened a new wing. Nurses trained on the ward daily. Dr Patel led the pilot."}]}]},"keywords":[{"id":"kw1","text":"hospital","target_sentence_index":0}]}'::jsonb, true, 'approved'),
  ('b1000001-0000-4000-8000-000000000012', 'a1000001-0000-4000-8000-000000000001',
   '{"passage":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"The curator restored the painting. Visitors queued before noon. Security checked every bag."}]}]},"keywords":[{"id":"kw1","text":"curator","target_sentence_index":0}]}'::jsonb, true, 'approved')
ON CONFLICT (id) DO UPDATE SET content = EXCLUDED.content, is_active = true, approval_status = 'approved';

SELECT throws_ok(
  $$SELECT public.ucat_live_start('10000000-0000-0000-0000-000000000001'::uuid, '50000000-0000-0000-0000-000000000005'::uuid)$$,
  '42501', 'Not assigned to this UCAT session',
  'DEV-598: a student cannot start a tutor-controlled session'
);

UPDATE public.sessions
SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1)
WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.staff_subjects(staff_id, subject_id)
SELECT '00000000-0000-0000-0000-000000000010', id FROM public.subjects WHERE name = 'UCAT'
ON CONFLICT DO NOTHING;

CREATE TEMP TABLE selected_sets AS
SELECT id, row_number() OVER (ORDER BY id) AS ordinal
FROM public.question_sets WHERE status = 'published' AND deleted_at IS NULL
ORDER BY id LIMIT 2;
SELECT is((SELECT count(*) FROM selected_sets), 2::bigint, 'Seeded UCAT content supplies two published sets');
UPDATE public.question_sets SET status = 'draft' WHERE id = (SELECT id FROM selected_sets WHERE ordinal = 1);
SELECT throws_ok(
  $$SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', jsonb_build_array(jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT id FROM selected_sets WHERE ordinal = 1))))$$,
  '22023', 'Invalid session preparation', 'DEV-598: the session picker cannot attach an unpublished set by ID'
);
UPDATE public.question_sets SET status = 'published' WHERE id = (SELECT id FROM selected_sets WHERE ordinal = 1);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
CREATE TEMP TABLE created_lesson AS
SELECT * FROM public.ucat_live_save_lesson(
  '00000000-0000-0000-0000-000000000010', NULL, NULL, 'Reading data practice',
  jsonb_build_array(jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT id FROM selected_sets WHERE ordinal = 1)))
);
SELECT is(
  (SELECT name FROM public.vtutor_ucat_live_lessons WHERE id = (SELECT lesson_id FROM created_lesson)),
  'Reading data practice', 'DEV-598: a UCAT tutor can create and read a reusable Lesson'
);
SELECT is(
  (SELECT resources->0->>'resource_id' FROM public.vtutor_ucat_live_lessons WHERE id = (SELECT lesson_id FROM created_lesson)),
  (SELECT id::text FROM selected_sets WHERE ordinal = 1), 'DEV-598: a saved Lesson preserves its resource'
);

INSERT INTO public.ucat_live_lessons (id, name)
VALUES ('a5980000-0000-4000-8000-000000000001', 'Reading data under time');
INSERT INTO public.ucat_live_lesson_resources (lesson_id, position, resource_kind, resource_id)
SELECT 'a5980000-0000-4000-8000-000000000001', 0, 'set', id FROM selected_sets WHERE ordinal = 1;
SELECT throws_ok(
  $$SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', '[]'::jsonb)$$,
  '42501', 'Not assigned to this UCAT session',
  'DEV-598: an unassigned tutor cannot save session preparation'
);
SELECT lives_ok(
  $$SELECT public.ucat_live_replace_attachments(
    '00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
    jsonb_build_array(jsonb_build_object('resource_kind', 'skill-trainer', 'resource_id',
      (SELECT id FROM public.ucat_skill_trainers WHERE key = 'find_word'))))$$,
  'DEV-598: an assigned tutor can attach an enabled skill trainer'
);
SELECT lives_ok(
  $$SELECT public.ucat_live_replace_attachments(
    '00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
    jsonb_build_array(
      jsonb_build_object('lesson_id', 'a5980000-0000-4000-8000-000000000001'),
      jsonb_build_object('lesson_id', 'a5980000-0000-4000-8000-000000000001'),
      jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT id FROM selected_sets WHERE ordinal = 1))
    ))$$,
  'DEV-598: an assigned tutor can save repeated ordered preparation placements'
);
UPDATE public.question_sets SET status = 'draft' WHERE id = (SELECT id FROM selected_sets WHERE ordinal = 1);
SELECT lives_ok(
  $$SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', jsonb_build_array(
    jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT id FROM selected_sets WHERE ordinal = 1)),
    jsonb_build_object('lesson_id', 'a5980000-0000-4000-8000-000000000001'),
    jsonb_build_object('lesson_id', 'a5980000-0000-4000-8000-000000000001')))$$,
  'DEV-598: existing unavailable placements can be reordered when saving preparation'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', jsonb_build_array(
    jsonb_build_object('lesson_id', 'a5980000-0000-4000-8000-000000000001'),
    jsonb_build_object('lesson_id', 'a5980000-0000-4000-8000-000000000001'),
    jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT id FROM selected_sets WHERE ordinal = 1)),
    jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT id FROM selected_sets WHERE ordinal = 1))))$$,
  '22023', 'Invalid session preparation', 'DEV-598: retaining an unavailable placement cannot add a new occurrence'
);
UPDATE public.question_sets SET status = 'published' WHERE id = (SELECT id FROM selected_sets WHERE ordinal = 1);
SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', jsonb_build_array(
  jsonb_build_object('lesson_id', 'a5980000-0000-4000-8000-000000000001'),
  jsonb_build_object('lesson_id', 'a5980000-0000-4000-8000-000000000001'),
  jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT id FROM selected_sets WHERE ordinal = 1))));
SELECT throws_ok(
  $$SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', '[{"resource_kind":"set","resource_id":"a5980000-0000-4000-8000-000000000099"}]'::jsonb)$$,
  '22023', 'Invalid session preparation',
  'DEV-598: an invalid resource cannot replace saved preparation'
);

SELECT throws_ok(
  $$SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010'::uuid, '50000000-0000-0000-0000-000000000005'::uuid)$$,
  '42501', 'Not assigned to this UCAT session',
  'DEV-598: an assigned tutor must enter the room before starting'
);
SELECT throws_ok(
  $$SELECT * FROM public.ucat_live_save_lesson('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000001', 0, 'Reading data under time', '[]'::jsonb)$$,
  '42501', 'UCAT tutor access required',
  'DEV-598: a student cannot edit a reusable Lesson'
);
SELECT lives_ok(
  $$SELECT * FROM public.ucat_live_save_lesson('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000001', 0, 'Reading data under time',
    jsonb_build_array(jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT id FROM selected_sets WHERE ordinal = 2))))$$,
  'DEV-598: an assigned tutor can update a reusable Lesson before Start'
);
SELECT throws_ok(
  $$SELECT * FROM public.ucat_live_save_lesson('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000001', 0, 'Stale edit', '[]'::jsonb)$$,
  'PT409', 'Lesson has changed',
  'DEV-598: a stale Lesson edit does not overwrite a newer save'
);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_session_attachments WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  3::bigint, 'DEV-598: the assigned tutor can read each preparation placement'
);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_session_attachments
   WHERE session_id = '50000000-0000-0000-0000-000000000005'
     AND lesson_resources->0->>'resource_id' = (SELECT id::text FROM selected_sets WHERE ordinal = 2)),
  2::bigint, 'DEV-598: repeated Lesson groups show their current resource before Start'
);
SELECT lives_ok(
  $$SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010'::uuid, '50000000-0000-0000-0000-000000000005'::uuid)$$,
  'DEV-598: an assigned tutor enters the waiting room'
);
SELECT is(public.ucat_live_media_actor('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor')->>'role', 'tutor', 'DEV-598: a present assigned tutor can receive waiting-room call authorization');
SELECT throws_ok($$SELECT public.ucat_live_call_publish('50000000-0000-0000-0000-000000000005', 'a5980000-0000-4000-8000-000000000020', 'ucat-a5980000-0000-4000-8000-000000000020', 'https://fixture.daily.co/ucat-a5980000-0000-4000-8000-000000000020', now() + interval '4 hours')$$, 'PT409', 'Session call unavailable', 'DEV-598: in-person sessions cannot publish an online call room');
INSERT INTO public.ucat_live_session_delivery(session_id, online) VALUES ('50000000-0000-0000-0000-000000000005', true);
SELECT public.ucat_live_call_reserve('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'a5980000-0000-4000-8000-000000000020', 'ucat-a5980000-0000-4000-8000-000000000020', now() + interval '4 hours');
SELECT public.ucat_live_call_reserve('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'a5980000-0000-4000-8000-000000000021', 'ucat-a5980000-0000-4000-8000-000000000021', now() + interval '4 hours');
SELECT is((SELECT count(*) FROM public.ucat_live_call_candidates WHERE session_id = '50000000-0000-0000-0000-000000000005'), 2::bigint, 'DEV-598: candidate room identities are recorded before provider creation');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_call_reserve(uuid,uuid,text,uuid,text,timestamptz)', 'EXECUTE'), 'DEV-598: clients cannot reserve call rooms');
SELECT throws_ok($$SELECT public.ucat_live_call_publish('50000000-0000-0000-0000-000000000005', 'a5980000-0000-4000-8000-000000000020', 'ucat-a5980000-0000-4000-8000-000000000020', 'https://fixture.daily.co/ucat-a5980000-0000-4000-8000-000000000020', now() + interval '4 hours')$$, '22023', 'Invalid call room', 'DEV-598: an unconfirmed provider room cannot be published');
SELECT public.ucat_live_call_mark_created('a5980000-0000-4000-8000-000000000020');
SELECT public.ucat_live_call_mark_created('a5980000-0000-4000-8000-000000000021');
CREATE TEMP TABLE first_call_room AS SELECT public.ucat_live_call_publish('50000000-0000-0000-0000-000000000005', 'a5980000-0000-4000-8000-000000000020', 'ucat-a5980000-0000-4000-8000-000000000020', 'https://fixture.daily.co/ucat-a5980000-0000-4000-8000-000000000020', now() + interval '4 hours') AS room;
SELECT is(public.ucat_live_call_publish('50000000-0000-0000-0000-000000000005', 'a5980000-0000-4000-8000-000000000021', 'ucat-a5980000-0000-4000-8000-000000000021', 'https://fixture.daily.co/ucat-a5980000-0000-4000-8000-000000000021', now() + interval '4 hours')->>'id', (SELECT room->>'id' FROM first_call_room), 'DEV-598: competing call-room publication keeps one session room');
SELECT ok((SELECT cleanup_requested_at IS NOT NULL FROM public.ucat_live_call_candidates WHERE id = 'a5980000-0000-4000-8000-000000000021') AND (SELECT cleanup_requested_at IS NULL FROM public.ucat_live_call_candidates WHERE id = 'a5980000-0000-4000-8000-000000000020'), 'DEV-598: the losing room is queued for cleanup without retiring the published room');
SELECT throws_ok($$SELECT public.ucat_live_call_request_cleanup('a5980000-0000-4000-8000-000000000020')$$, 'PT409', 'Call candidate unavailable', 'DEV-598: uncertain-create cleanup cannot retire a published room');
SELECT throws_ok($$SELECT public.ucat_live_call_publish('50000000-0000-0000-0000-000000000005', 'a5980000-0000-4000-8000-000000000021', 'ucat-a5980000-0000-4000-8000-000000000021', 'https://fixture.daily.co/ucat-a5980000-0000-4000-8000-000000000021', now() + interval '4 hours')$$, '22023', 'Invalid call room', 'DEV-598: a room queued for cleanup cannot later be published');
SELECT is(public.ucat_live_call_ready('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor')->>'id', (SELECT room->>'id' FROM first_call_room), 'DEV-598: the present tutor reads the published online call room');
SELECT throws_ok($$SELECT public.ucat_live_call_ready('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', 'tutor')$$, '42501', 'Not present in this UCAT session', 'DEV-598: an unassigned tutor cannot read the call room');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_call_ready(uuid,uuid,text)', 'EXECUTE'), 'DEV-598: clients cannot directly read private call rooms');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_call_publish(uuid,uuid,text,text,timestamptz)', 'EXECUTE'), 'DEV-598: clients cannot publish call rooms');
SELECT throws_ok($$SELECT public.ucat_live_media_actor('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', 'tutor')$$, '42501', 'Not present in this UCAT session', 'DEV-598: an unassigned tutor cannot receive call authorization');
SELECT throws_ok($$SELECT public.ucat_live_media_actor('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'student')$$, '42501', 'Not present in this UCAT session', 'DEV-598: a tutor cannot claim the student role for call authorization');
CREATE TEMP TABLE stale_tutor_call_identity AS SELECT public.ucat_live_call_identity('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'a5980000-0000-4000-8000-000000000020') AS id;
UPDATE public.ucat_live_session_presence SET last_seen_at = now() - interval '36 seconds' WHERE session_id = '50000000-0000-0000-0000-000000000005' AND staff_id = '00000000-0000-0000-0000-000000000010';
CREATE TEMP TABLE stale_tutor_call_ejection AS SELECT * FROM public.ucat_live_call_claim_ejections(20);
SELECT is((SELECT identity_id FROM stale_tutor_call_ejection), (SELECT id FROM stale_tutor_call_identity), 'DEV-598: stale call presence is queued for ejection');
SELECT public.ucat_live_call_complete_ejection((SELECT id FROM stale_tutor_call_identity), (SELECT lease_token FROM stale_tutor_call_ejection));
SELECT throws_ok($$SELECT public.ucat_live_media_actor('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor')$$, '42501', 'Not present in this UCAT session', 'DEV-598: stale tutor presence cannot authorize a new call token');
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_media_actor(uuid,uuid,text)', 'EXECUTE'), 'DEV-598: clients cannot issue call authorization directly');
CREATE TEMP TABLE exiting_tutor_call_identity AS SELECT public.ucat_live_call_identity('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'a5980000-0000-4000-8000-000000000020') AS id;
SELECT isnt((SELECT id FROM exiting_tutor_call_identity), (SELECT id FROM stale_tutor_call_identity), 'DEV-598: a returning tutor receives a new identity after stale presence');
SELECT lives_ok(
  $$SELECT public.ucat_live_leave('00000000-0000-0000-0000-000000000010'::uuid, '50000000-0000-0000-0000-000000000005'::uuid)$$,
  'DEV-598: an assigned tutor can exit the room without starting it'
);
SELECT ok((SELECT revoked_at IS NOT NULL FROM public.ucat_live_call_identities WHERE id = (SELECT id FROM exiting_tutor_call_identity)), 'DEV-598: exiting the room records the call identity for ejection');
CREATE TEMP TABLE exiting_tutor_call_ejection AS SELECT * FROM public.ucat_live_call_claim_ejections(20);
SELECT public.ucat_live_call_complete_ejection((SELECT id FROM exiting_tutor_call_identity), (SELECT lease_token FROM exiting_tutor_call_ejection));
SELECT throws_ok(
  $$SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010'::uuid, '50000000-0000-0000-0000-000000000005'::uuid)$$,
  '42501', 'Not assigned to this UCAT session',
  'DEV-598: a tutor who exited cannot start without rejoining'
);
SELECT lives_ok(
  $$SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010'::uuid, '50000000-0000-0000-0000-000000000005'::uuid)$$,
  'DEV-598: an assigned tutor can rejoin the room'
);
INSERT INTO public.sessions_staff(session_id, staff_id, type)
VALUES ('50000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000012', 'SECONDARY_TUTOR');
DELETE FROM public.staff_subjects WHERE staff_id = '00000000-0000-0000-0000-000000000012' AND subject_id IN (SELECT id FROM public.subjects WHERE name = 'UCAT');
DELETE FROM public.classes_staff WHERE staff_id = '00000000-0000-0000-0000-000000000012' AND class_id IN (SELECT id FROM public.classes WHERE subject_id IN (SELECT id FROM public.subjects WHERE name = 'UCAT'));
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000012","role":"authenticated"}', true);
SELECT is(public.is_ucat_tutor(), false, 'DEV-598: assigned session tutor has no separate UCAT profile');
SELECT ok(jsonb_array_length(public.ucat_live_session_catalog('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005')->'sets') >= 2,
  'DEV-598: the assigned tutor can read the session resource catalog without a UCAT profile');
SELECT ok(EXISTS (
  SELECT 1 FROM jsonb_array_elements(public.ucat_live_session_catalog('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005')->'sets') item
  WHERE item->>'name' = 'Verbal Reasoning Full Set 1'
), 'DEV-598: session catalog presents the established set display name');
SELECT throws_ok(
  $$SELECT public.ucat_live_session_catalog('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005')$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot read the session resource catalog'
);
UPDATE public.ucat_skill_trainer_items SET approval_status = 'pending' WHERE id = 'b1000001-0000-4000-8000-000000000011';
SELECT ok(EXISTS (
  SELECT 1 FROM jsonb_array_elements(public.ucat_live_session_trainer_preview('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', 'a1000001-0000-4000-8000-000000000001')) item
  WHERE item->>'id' = 'b1000001-0000-4000-8000-000000000012'
), 'DEV-598: the assigned tutor can preview an approved trainer item without a UCAT profile');
SELECT ok(NOT EXISTS (
  SELECT 1 FROM jsonb_array_elements(public.ucat_live_session_trainer_preview('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', 'a1000001-0000-4000-8000-000000000001')) item
  WHERE item->>'id' = 'b1000001-0000-4000-8000-000000000011'
), 'DEV-598: session previews do not expose pending trainer items');
SELECT throws_ok(
  $$SELECT public.ucat_live_session_trainer_preview('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', 'a1000001-0000-4000-8000-000000000001')$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot preview session trainers'
);
SELECT ok(jsonb_array_length(public.ucat_live_session_question_preview('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', 'set', (SELECT id FROM selected_sets WHERE ordinal = 1))) > 0,
  'DEV-598: the assigned tutor can load a published set preview without a UCAT profile');
INSERT INTO public.ucat_learning_module_blocks (learning_module_id, block_type, index, question_stem_id)
SELECT 'f2000000-0000-4000-8000-000000000001', 'question_stem',
  (SELECT COALESCE(max(index), -1) + 1 FROM public.ucat_learning_module_blocks WHERE learning_module_id = 'f2000000-0000-4000-8000-000000000001' AND deleted_at IS NULL), member.question_stem_id
FROM public.question_stems_question_sets member WHERE member.question_set_id = (SELECT id FROM selected_sets WHERE ordinal = 1)
ORDER BY member.index LIMIT 1;
SELECT ok(EXISTS (
  SELECT 1 FROM jsonb_array_elements(public.ucat_live_session_module_preview('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', 'f2000000-0000-4000-8000-000000000001')->'blocks') block
  WHERE block->>'question_stem_id' = (SELECT question_stem_id::text FROM public.question_stems_question_sets WHERE question_set_id = (SELECT id FROM selected_sets WHERE ordinal = 1) ORDER BY index LIMIT 1)
), 'DEV-598: the module preview preserves its linked question stem');
INSERT INTO public.ucat_learning_module_blocks (learning_module_id, block_type, index, question_id)
SELECT 'f2000000-0000-4000-8000-000000000001', 'question',
  (SELECT COALESCE(max(index), -1) + 1 FROM public.ucat_learning_module_blocks WHERE learning_module_id = 'f2000000-0000-4000-8000-000000000001' AND deleted_at IS NULL), question.id
FROM public.ucat_questions question JOIN public.question_stems_question_sets member ON member.question_stem_id = question.question_stem_id
WHERE member.question_set_id = (SELECT id FROM selected_sets WHERE ordinal = 1) AND question.deleted_at IS NULL ORDER BY member.index, question.index LIMIT 1;
CREATE TEMP TABLE lesson_preview_neighbor AS
SELECT q.id, q.question_stem_id, q.index FROM public.ucat_questions q
WHERE q.deleted_at IS NULL AND q.question_stem_id <> (SELECT question_stem_id FROM public.ucat_questions WHERE id = (SELECT question_id FROM public.ucat_learning_module_blocks WHERE learning_module_id = 'f2000000-0000-4000-8000-000000000001' AND question_id IS NOT NULL AND deleted_at IS NULL ORDER BY index DESC LIMIT 1)) ORDER BY q.id LIMIT 1;
UPDATE public.ucat_questions SET question_stem_id = (SELECT question_stem_id FROM public.ucat_questions WHERE id = (SELECT question_id FROM public.ucat_learning_module_blocks WHERE learning_module_id = 'f2000000-0000-4000-8000-000000000001' AND question_id IS NOT NULL AND deleted_at IS NULL ORDER BY index DESC LIMIT 1)), index = 999 WHERE id = (SELECT id FROM lesson_preview_neighbor);
SELECT is(jsonb_array_length(public.ucat_live_session_question_preview('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', 'question', (SELECT question_id FROM public.ucat_learning_module_blocks WHERE learning_module_id = 'f2000000-0000-4000-8000-000000000001' AND question_id IS NOT NULL AND deleted_at IS NULL ORDER BY index DESC LIMIT 1))->0->'questions'), 1,
  'DEV-598: a Lesson question preview contains only the selected question');
SELECT is(public.ucat_live_session_question_preview('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', 'question', (SELECT question_id FROM public.ucat_learning_module_blocks WHERE learning_module_id = 'f2000000-0000-4000-8000-000000000001' AND question_id IS NOT NULL AND deleted_at IS NULL ORDER BY index DESC LIMIT 1))->0->'questions'->0->>'id',
  (SELECT question_id::text FROM public.ucat_learning_module_blocks WHERE learning_module_id = 'f2000000-0000-4000-8000-000000000001' AND question_id IS NOT NULL AND deleted_at IS NULL ORDER BY index DESC LIMIT 1), 'DEV-598: a Lesson question preview shows the selected question');
UPDATE public.ucat_questions q SET question_stem_id = original.question_stem_id, index = original.index FROM lesson_preview_neighbor original WHERE q.id = original.id;
SELECT ok(EXISTS (
  SELECT 1 FROM jsonb_array_elements(public.ucat_live_session_module_preview('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', 'f2000000-0000-4000-8000-000000000001')->'blocks') block
  JOIN public.ucat_questions question ON question.id::text = block->>'question_id'
  WHERE block->>'question_stem_id' = question.question_stem_id::text
), 'DEV-598: the module preview resolves the stem for a linked question');
SELECT is(public.ucat_live_session_module_preview('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', 'f2000000-0000-4000-8000-000000000001')->>'title',
  'Reading comprehension foundations', 'DEV-598: a profile-free assigned tutor can preview a published learning module');
SELECT is(public.ucat_live_session_module_preview('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', 'f2000000-0000-4000-8000-000000000001')->'blocks'->0->'content'->'body'->'content'->0->'content'->0->>'text',
  'Learn the method, apply it to a short example, then explain why each tempting alternative is wrong.', 'DEV-598: the learning-module preview contains the saved lesson text');
SELECT throws_ok(
  $$SELECT public.ucat_live_session_module_preview('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', 'f2000000-0000-4000-8000-000000000001')$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot preview a session learning module'
);
SELECT is(public.ucat_live_session_question_preview('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', 'mock', 'f4000000-0000-4000-8000-000000000001')->0->>'group_label',
  'Verbal Reasoning', 'DEV-598: a profile-free tutor sees a mock preview in section order');
SELECT throws_ok(
  $$SELECT public.ucat_live_session_question_preview('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', 'set', (SELECT id FROM selected_sets WHERE ordinal = 1))$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot preview a session set'
);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT lives_ok(
  $$SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000012'::uuid, '50000000-0000-0000-0000-000000000005'::uuid)$$,
  'DEV-598: another assigned tutor enters the waiting room'
);
SELECT lives_ok(
  $$SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000012'::uuid, '50000000-0000-0000-0000-000000000005'::uuid)$$,
  'DEV-598: either present assigned tutor can start the room'
);
SELECT lives_ok(
  $$SELECT public.ucat_live_leave('00000000-0000-0000-0000-000000000012'::uuid, '50000000-0000-0000-0000-000000000005'::uuid)$$,
  'DEV-598: an assigned tutor can exit a started room'
);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  3::bigint, 'DEV-598: Exit does not end or clear the started room'
);
SELECT lives_ok(
  $$SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000012'::uuid, '50000000-0000-0000-0000-000000000005'::uuid)$$,
  'DEV-598: an assigned tutor can rejoin a started room'
);
SELECT is(
  (SELECT active_block_id FROM public.vtutor_ucat_live_session_state WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  (SELECT id FROM public.vtutor_ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 0),
  'DEV-598: Start presents the first block'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005',
    (SELECT id FROM public.vtutor_ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 1), 0)$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot move the room'
);
SELECT lives_ok(
  $$SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005',
    (SELECT id FROM public.vtutor_ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 1), 0)$$,
  'DEV-598: a present assigned tutor can move to another block'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005',
    (SELECT id FROM public.vtutor_ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 2), 0)$$,
  'PT409', 'Session has changed', 'DEV-598: a stale co-tutor move cannot advance the room twice'
);
SELECT is(
  (SELECT active_block_id FROM public.vtutor_ucat_live_session_state WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  (SELECT id FROM public.vtutor_ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND position = 1),
  'DEV-598: the room stays on the block selected by the first move'
);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND visited_at IS NOT NULL),
  2::bigint, 'DEV-598: the initial and newly presented blocks remain visited'
);
SELECT is(
  (SELECT count(DISTINCT id) FROM public.vtutor_ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  3::bigint, 'DEV-598: each occurrence has its own block identity'
);
SELECT is(
  (SELECT array_agg(resource_id ORDER BY position) FROM public.vtutor_ucat_live_session_blocks
    WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  ARRAY[(SELECT id FROM selected_sets WHERE ordinal = 2), (SELECT id FROM selected_sets WHERE ordinal = 2),
    (SELECT id FROM selected_sets WHERE ordinal = 1)],
  'DEV-598: Lesson edits before Start are included in attachment order'
);
SELECT lives_ok(
  $$SELECT * FROM public.ucat_live_save_lesson('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000001', 1, 'Reading data under time',
    jsonb_build_array(jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT id FROM selected_sets WHERE ordinal = 1))))$$,
  'DEV-598: an assigned tutor can edit the reusable Lesson after Start'
);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005'
    AND resource_id = (SELECT id FROM selected_sets WHERE ordinal = 2)),
  2::bigint, 'DEV-598: Lesson edits after Start do not rewrite the started sequence'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010'::uuid, '50000000-0000-0000-0000-000000000005'::uuid)$$,
  'PT409', 'Session already started',
  'DEV-598: a repeated Start does not replace the snapshot'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', '[]'::jsonb)$$,
  'PT409', 'Session already started',
  'DEV-598: preparation cannot rewrite an already-started session'
);
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.ucat_live_start(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_replace_attachments(uuid,uuid,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_leave(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_move(uuid,uuid,uuid,integer)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_session_catalog(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_session_trainer_preview(uuid,uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_session_question_preview(uuid,uuid,text,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_session_module_preview(uuid,uuid,uuid)', 'EXECUTE'),
  'DEV-598: browsers cannot invoke privileged session commands directly'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_student_join((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000003'), '50000000-0000-0000-0000-000000000005')$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned student cannot enter the live room'
);
SELECT lives_ok(
  $$SELECT public.ucat_live_student_join((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005')$$,
  'DEV-598: an assigned signed-in student can enter the room'
);
SELECT is(public.ucat_live_media_actor('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', 'student')->>'role', 'student', 'DEV-598: a present assigned student can receive call authorization');
CREATE TEMP TABLE student_call_identity AS SELECT public.ucat_live_call_identity('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', 'student', 'a5980000-0000-4000-8000-000000000020') AS id;
SELECT is(public.ucat_live_call_identity('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', 'student', 'a5980000-0000-4000-8000-000000000020'), (SELECT id FROM student_call_identity), 'DEV-598: an unchanged student assignment keeps its call identity');
SELECT throws_ok($$SELECT public.ucat_live_media_actor('10000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000005', 'student')$$, '42501', 'Not present in this UCAT session', 'DEV-598: an unassigned student cannot receive call authorization');
SELECT is(
  jsonb_array_length(public.ucat_live_student_state((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005')->'blocks'),
  3, 'DEV-598: an assigned student sees the current shared block sequence'
);
CREATE TEMP TABLE live_self_study AS SELECT gen_random_uuid() AS id;
SELECT public.create_ucat_exam_attempt_records(
  p_attempt_kind => 'set', p_student_id => '10000000-0000-0000-0000-000000000001',
  p_attempt_id => (SELECT id FROM live_self_study), p_resource_id => (SELECT id FROM selected_sets WHERE ordinal = 2),
  p_engine_snapshot => '{"state":{"phase":"intro"},"examTiming":{"setModeTiming":{"setTimeLimitSeconds":1320}}}'::jsonb,
  p_current_segment_ends_at => NULL, p_was_timed => false, p_study_plan_task_id => NULL);
CREATE TEMP TABLE live_set_attempt AS
SELECT public.ucat_live_student_start_set(
  (SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005',
  (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005')
) AS attempt;
SELECT is(
  public.ucat_live_student_start_set((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
    '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005')),
  (SELECT attempt FROM live_set_attempt),
  'DEV-598: re-entering a set retains the original attempt and deadline'
);
SELECT is((SELECT attempt_id FROM public.ucat_active_exam_attempts WHERE student_id = '10000000-0000-0000-0000-000000000001'),
  (SELECT id FROM live_self_study), 'DEV-598: starting live work preserves the active self-study attempt');
CREATE TEMP TABLE original_live_marking AS SELECT marking_snapshot FROM public.ucat_live_student_set_attempts
WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid);
SELECT ok(jsonb_array_length((SELECT marking_snapshot FROM original_live_marking)) > 0,
  'DEV-598: live work snapshots its marking definitions at start');
SELECT ok((SELECT bool_and(question->'content_snapshot' IS NOT NULL AND jsonb_typeof(question->'content_snapshot') = 'object')
  FROM original_live_marking, LATERAL jsonb_array_elements(marking_snapshot) question)
  AND (SELECT jsonb_typeof(set_content_snapshot) = 'object' FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)),
  'DEV-598: live work preserves question and set content for later review');
SELECT ok(NOT (SELECT attempt::text LIKE '%answer_key_value%' FROM live_set_attempt)
  AND public.ucat_live_student_state((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
    '50000000-0000-0000-0000-000000000005')::text NOT LIKE '%answer_key_value%',
  'DEV-598: student room state and start responses do not disclose marking keys');
CREATE TEMP TABLE live_correct_key AS SELECT (option->>'id')::uuid AS id
FROM original_live_marking, LATERAL jsonb_array_elements(marking_snapshot) question,
  LATERAL jsonb_array_elements(question->'options') option WHERE option->>'answer_key_value' = 'correct' LIMIT 1;
SELECT is((SELECT count(*) FROM live_correct_key), 1::bigint, 'The seeded live set supplies a keyed answer for the snapshot check');
UPDATE public.question_answer_options SET answer_key_value = NULL WHERE id = (SELECT id FROM live_correct_key);
SELECT is((SELECT marking_snapshot FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)),
  (SELECT marking_snapshot FROM original_live_marking), 'DEV-598: later answer-key edits do not rewrite the live marking snapshot');
UPDATE public.question_answer_options SET answer_key_value = 'correct' WHERE id = (SELECT id FROM live_correct_key);
SELECT throws_ok(
  $$SELECT public.ucat_live_student_start_set((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
    '50000000-0000-0000-0000-000000000005', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND id <> (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005') LIMIT 1))$$,
  'PT409', 'This block is not active', 'DEV-598: a student cannot start work in an off-block set'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_student_start_set((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000003'),
    '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'))$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned student cannot start a live set'
);
CREATE TEMP TABLE live_set_content AS
SELECT public.ucat_live_student_set_content((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005')) AS content;
CREATE TEMP TABLE original_live_stem AS SELECT id, stem_text FROM public.question_stems WHERE id = (((SELECT content FROM live_set_content)->0->>'id')::uuid);
UPDATE public.question_stems SET stem_text = '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Revised passage for the next session."}]}]}'::jsonb WHERE id = (SELECT id FROM original_live_stem);
SELECT is(public.ucat_live_student_set_content('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005')), (SELECT content FROM live_set_content), 'DEV-598: catalog edits do not change the content of a started live attempt');
UPDATE public.question_stems SET stem_text = (SELECT stem_text FROM original_live_stem) WHERE id = (SELECT id FROM original_live_stem);
SELECT ok(jsonb_array_length((SELECT content FROM live_set_content)) > 0
  AND jsonb_path_exists((SELECT content FROM live_set_content), '$[*].questions[*].answer_options[*].answer_text'),
  'DEV-598: a started live set returns its actual stems and answer choices');
SELECT ok(NOT jsonb_path_exists((SELECT content FROM live_set_content), 'strict $.**.answer_key_value')
  AND NOT jsonb_path_exists((SELECT content FROM live_set_content), 'strict $.**.answer_explanation'),
  'DEV-598: student live content does not expose answer keys or explanations');
SELECT throws_ok(
  $$SELECT public.ucat_live_student_set_content((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000003'),
    '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'))$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned student cannot read live set content'
);
CREATE TEMP TABLE live_single_choice AS
SELECT question.id AS question_id, option.id AS option_id FROM public.ucat_live_student_set_attempts attempt
JOIN public.question_stems_question_sets member ON member.question_set_id = attempt.question_set_id
JOIN public.ucat_questions question ON question.question_stem_id = member.question_stem_id AND question.deleted_at IS NULL
JOIN public.question_answer_options option ON option.question_id = question.id AND option.deleted_at IS NULL
WHERE attempt.student_id = '10000000-0000-0000-0000-000000000001'
  AND question.answer_scheme IN ('single_choice', 'situational_judgement_rating') ORDER BY member.index, question.index, option.index LIMIT 1;
SELECT is((SELECT count(*) FROM live_single_choice), 1::bigint, 'Seeded live set supplies a single-choice question');
INSERT INTO public.student_subscriptions (student_id, subject_id, stripe_subscription_id, status, plan_tier, billing_interval)
SELECT '10000000-0000-0000-0000-000000000001', id, 'sub_dev686_completed_fixture', 'active', 'unlimited', 'month'
FROM public.subjects WHERE name = 'UCAT'
ON CONFLICT (student_id, subject_id) DO UPDATE
SET status = 'active', stripe_subscription_id = 'sub_dev686_completed_fixture';
UPDATE public.students SET ucat_online_tier_override = 'default' WHERE id = '10000000-0000-0000-0000-000000000001';
CREATE TEMP TABLE live_practice_credit_baseline AS SELECT public.count_submitted_attempts_today('10000000-0000-0000-0000-000000000001', 'Australia/Adelaide') AS count;
SELECT is(
  public.ucat_live_student_save_single_choice((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
    '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
    (SELECT question_id FROM live_single_choice), (SELECT option_id FROM live_single_choice))->'responses'->((SELECT question_id FROM live_single_choice)::text)->>'selectedOptionId',
  (SELECT option_id::text FROM live_single_choice), 'DEV-598: a live student can save an answer to the active set');
SELECT is(
  public.ucat_live_student_start_set((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
    '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'))->'responses'->((SELECT question_id FROM live_single_choice)::text)->>'selectedOptionId',
  (SELECT option_id::text FROM live_single_choice), 'DEV-598: returning to a live set restores its saved answer');
SELECT throws_ok(
  $$SELECT public.ucat_live_student_save_single_choice((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
    '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
    (SELECT question_id FROM live_single_choice), (SELECT id FROM public.question_answer_options WHERE question_id <> (SELECT question_id FROM live_single_choice) LIMIT 1))$$,
  '22023', 'Invalid set response', 'DEV-598: an answer option from another question is rejected');
UPDATE public.question_answer_options SET deleted_at = now() WHERE id = (SELECT option_id FROM live_single_choice);
UPDATE public.ucat_questions SET deleted_at = now() WHERE id = (SELECT question_id FROM live_single_choice);
SELECT is(public.ucat_live_student_save_single_choice('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), (SELECT question_id FROM live_single_choice), (SELECT option_id FROM live_single_choice))->'responses'->((SELECT question_id FROM live_single_choice)::text)->>'selectedOptionId', (SELECT option_id::text FROM live_single_choice), 'DEV-598: a student can answer a frozen single-choice option after its catalog entry is removed');
UPDATE public.ucat_questions SET deleted_at = NULL WHERE id = (SELECT question_id FROM live_single_choice);
UPDATE public.question_answer_options SET deleted_at = NULL WHERE id = (SELECT option_id FROM live_single_choice);
CREATE TEMP TABLE current_score_input AS SELECT public.ucat_live_student_current_score_input('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005')) AS value;
SELECT is(public.ucat_live_student_record_current_score('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), (SELECT value->'responses' FROM current_score_input), 1, 1), true,
  'DEV-598: the service can record a current score against the responses it scored');
SELECT is(public.ucat_live_student_record_current_score('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), '{}'::jsonb, 0, 0), false,
  'DEV-598: a stale scoring result cannot replace the current score');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_current_score_input(uuid,uuid,uuid)', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.ucat_live_student_record_current_score(uuid,uuid,uuid,jsonb,numeric,integer)', 'EXECUTE'),
  'DEV-598: browsers cannot read marking keys or record current scores');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_student_work WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'), 1::bigint,
  'DEV-598: the assigned tutor can see started work during the session');
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_session_review WHERE session_id = '50000000-0000-0000-0000-000000000005'), 0::bigint,
  'DEV-598: ended-session review remains unavailable before End');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000012","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_student_work WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'), 1::bigint,
  'DEV-598: an assigned tutor without a UCAT profile can see started session work');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is((SELECT answered_count FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'),
  1::bigint, 'DEV-598: the assigned tutor can see the student’s current set progress');
SELECT is((SELECT score_points FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'),
  1::numeric, 'DEV-598: the assigned tutor can see the score for the current responses');
SELECT is((SELECT correct_count FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'), 1,
  'DEV-598: the assigned tutor can see the fully correct answer count');
SELECT is((SELECT question_position FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'),
  1::bigint, 'DEV-598: the assigned tutor can see the current question position');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  0::bigint, 'DEV-598: another tutor cannot see the session’s student progress');
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_student_work WHERE session_id = '50000000-0000-0000-0000-000000000005'), 0::bigint,
  'DEV-598: an unassigned tutor cannot see session work');
RESET ROLE;
SELECT is(jsonb_array_length(public.ucat_live_tutor_current_set('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), '10000000-0000-0000-0000-000000000001')->'questions'), 1,
  'DEV-598: an assigned present tutor sees only the answered question in the live partial attempt');
UPDATE public.ucat_live_session_presence SET last_seen_at = now() - interval '36 seconds' WHERE session_id = '50000000-0000-0000-0000-000000000005' AND staff_id = '00000000-0000-0000-0000-000000000012';
SELECT throws_ok($$SELECT public.ucat_live_tutor_current_set('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), '10000000-0000-0000-0000-000000000001')$$,
  '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: a tutor who is no longer present cannot inspect a live attempt');
UPDATE public.ucat_live_session_presence SET last_seen_at = now() WHERE session_id = '50000000-0000-0000-0000-000000000005' AND staff_id = '00000000-0000-0000-0000-000000000012';
SELECT throws_ok($$SELECT public.ucat_live_tutor_current_set('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), '10000000-0000-0000-0000-000000000001')$$,
  '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: another tutor cannot inspect a live student attempt');
SELECT throws_ok($$SELECT public.ucat_live_tutor_current_set('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), '10000000-0000-0000-0000-000000000006')$$,
  '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: live attempt detail denies off-roster students');
SELECT throws_ok($$SELECT public.ucat_live_tutor_current_set('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), '10000000-0000-0000-0000-000000000002')$$,
  'PT409', 'No set attempt for this block', 'DEV-598: an assigned student without an attempt cannot expose another student’s work');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_tutor_current_set(uuid,uuid,uuid,uuid)', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.ucat_live_set_review_payload(uuid,uuid,uuid)', 'EXECUTE'),
  'DEV-598: the live attempt reader and raw payload cannot be called by clients');
SELECT ok(jsonb_typeof(public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001')->'sectionSummaries') = 'array',
  'DEV-598: an assigned tutor without a UCAT profile can read scoped overall progress');
SELECT ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001')->'setAttempts') entry WHERE entry->>'id' = (SELECT id::text FROM live_self_study)),
  'DEV-598: scoped section history excludes the unfinished self-study attempt');
SELECT throws_ok($$SELECT public.ucat_live_tutor_progress_set_detail('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', (SELECT id FROM live_self_study))$$,
  'PT409', 'Set attempt unavailable', 'DEV-598: scoped Progress detail excludes an unfinished self-study set');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_tutor_progress_set_detail(uuid,uuid,uuid,uuid)', 'EXECUTE'),
  'DEV-598: browsers cannot call scoped completed-set detail directly');
SELECT throws_ok($$SELECT public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001')$$,
  '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot read scoped overall progress');
SELECT throws_ok($$SELECT public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000006')$$,
  '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: an off-roster student is denied scoped overall progress');
SELECT throws_ok($$SELECT public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000010', (SELECT id FROM created_online_session), '10000000-0000-0000-0000-000000000001')$$,
  '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: a different session does not authorize overall progress');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_tutor_progress(uuid,uuid,uuid)', 'EXECUTE'),
  'DEV-598: the scoped overall progress service cannot be called directly by clients');
SELECT is((public.ucat_live_student_state('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->'current_attempt'->>'score_pending')::boolean, false,
  'DEV-598: current student state does not request a score retry');
SELECT public.ucat_live_student_save_single_choice('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), (SELECT question_id FROM live_single_choice), NULL);
SELECT is((public.ucat_live_student_state('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->'current_attempt'->>'score_pending')::boolean, true,
  'DEV-598: changed responses request a current score retry');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is((SELECT score_points FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'), NULL::numeric,
  'DEV-598: the tutor does not see a score for outdated responses');
SELECT is((SELECT correct_count FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'), NULL::integer,
  'DEV-598: the tutor does not see a correct count for outdated responses');
RESET ROLE;
SELECT public.ucat_live_student_save_single_choice('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), (SELECT question_id FROM live_single_choice), (SELECT option_id FROM live_single_choice));
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
CREATE TEMP TABLE live_next_question AS
SELECT question.id FROM public.ucat_live_student_set_attempts attempt
JOIN public.question_stems_question_sets member ON member.question_set_id = attempt.question_set_id
JOIN public.ucat_questions question ON question.question_stem_id = member.question_stem_id AND question.deleted_at IS NULL
WHERE attempt.student_id = '10000000-0000-0000-0000-000000000001' AND question.id <> (SELECT question_id FROM live_single_choice)
ORDER BY member.index, question.index LIMIT 1;
SELECT is((SELECT count(*) FROM live_next_question), 1::bigint, 'Seeded live set supplies a second question');
SELECT is(public.ucat_live_student_move_question((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  (SELECT id FROM live_next_question))->>'current_question_id', (SELECT id::text FROM live_next_question),
  'DEV-598: navigating without answering saves the student’s position');
SELECT is(public.ucat_live_student_start_set((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'))->>'current_question_id',
  (SELECT id::text FROM live_next_question), 'DEV-598: re-entering restores the student’s unanswered question position');
UPDATE public.ucat_live_student_set_attempts SET deadline_at = now() - interval '1 second'
WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid);
SELECT throws_ok(
  $$SELECT public.ucat_live_student_save_single_choice((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
    '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
    (SELECT question_id FROM live_single_choice), (SELECT option_id FROM live_single_choice))$$,
  'PT409', 'The set timer has expired', 'DEV-598: a live student cannot save after the original deadline');
CREATE TEMP TABLE finished_live_set AS SELECT public.ucat_live_student_finish_set(
  (SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005')) AS attempt;
SELECT is((SELECT attempt->>'completed_at' FROM finished_live_set)::timestamptz,
  (SELECT deadline_at FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)),
  'DEV-598: finishing after the deadline preserves the deadline as the completion time');
SELECT is(public.ucat_live_student_finish_set((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005')),
  (SELECT attempt FROM finished_live_set), 'DEV-598: finishing again preserves the final live answers and completion time');
SELECT is((SELECT attempt_id FROM public.ucat_active_exam_attempts WHERE student_id = '10000000-0000-0000-0000-000000000001'),
  (SELECT id FROM live_self_study), 'DEV-598: finishing live work leaves the active self-study attempt intact');
SELECT throws_ok($$SELECT public.ucat_live_student_save_single_choice((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  (SELECT question_id FROM live_single_choice), (SELECT option_id FROM live_single_choice))$$,
  'PT409', 'This set is complete', 'DEV-598: completed live answers cannot be changed');
CREATE TEMP TABLE completed_live_block AS SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005';
UPDATE public.ucat_live_sessions SET active_block_id = (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' AND id <> (SELECT active_block_id FROM completed_live_block) LIMIT 1)
WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT is(public.ucat_live_student_finish_set((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM completed_live_block)),
  (SELECT attempt FROM finished_live_set), 'DEV-598: a completed set can retry scoring after the tutor advances');
UPDATE public.ucat_live_sessions SET active_block_id = (SELECT active_block_id FROM completed_live_block)
WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT throws_ok($$SELECT public.ucat_live_student_move_question((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  (SELECT id FROM live_next_question))$$, 'PT409', 'This set is complete', 'DEV-598: completed live position cannot be changed');
SELECT throws_ok($$SELECT public.ucat_live_student_finish_set((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000003'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'))$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned student cannot finish someone else’s live work');
SELECT is(public.ucat_live_student_score_input((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'))->'marking_snapshot',
  (SELECT marking_snapshot FROM original_live_marking), 'DEV-598: the service marks the frozen live-set definition');
CREATE TEMP TABLE live_question_scores AS SELECT jsonb_object_agg(question->>'question_id', CASE WHEN question->>'question_id' = (SELECT question_id::text FROM live_single_choice) THEN 1 ELSE 0 END) AS scores FROM original_live_marking, LATERAL jsonb_array_elements(marking_snapshot) question;
DELETE FROM public.ucat_student_preparation_refresh_requests WHERE student_id = '10000000-0000-0000-0000-000000000001';
SELECT is(public.ucat_live_student_record_score((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), 1, 44, (SELECT scores FROM live_question_scores), 310, 'test-model')->>'score_points',
  '1', 'DEV-598: the completed live-set score is persisted separately');
SELECT ok(EXISTS (SELECT 1 FROM public.ucat_student_preparation_refresh_requests WHERE student_id = '10000000-0000-0000-0000-000000000001' AND requested_reasons @> ARRAY['activity_completed']), 'DEV-598: completed live set queues normal Study plan activity');
SELECT is((SELECT count(*) FROM public.student_question_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)
  AND completed_at IS NOT NULL AND live_session_id = '50000000-0000-0000-0000-000000000005'), 1::bigint,
  'DEV-598: completed live work creates one session-tagged set attempt for progress');
SELECT is((SELECT scaled_score FROM public.student_question_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)),
  310::numeric, 'DEV-598: the standard scaled score is retained in the completed attempt');
SELECT ok(jsonb_path_exists(public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001'), '$.setAttempts[*] ? (@.scaledScore == 310)'),
  'DEV-598: a profile-free assigned tutor sees the completed live score in overall progress');
SELECT is((SELECT entry->>'liveSessionId' FROM jsonb_array_elements(public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001')->'setAttempts') entry WHERE entry->>'id' = (SELECT attempt->>'id' FROM live_set_attempt)), '50000000-0000-0000-0000-000000000005',
  'DEV-598: scoped section history identifies the completed live set and its session');
SELECT is((public.ucat_live_tutor_progress_set_detail('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', (SELECT (attempt->>'id')::uuid FROM live_set_attempt))->'attempt'->>'scaled_score')::numeric, 310::numeric,
  'DEV-598: a profile-free assigned tutor can review a completed set in scoped Progress');
SELECT is(jsonb_array_length(public.ucat_live_tutor_progress_set_detail('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', (SELECT (attempt->>'id')::uuid FROM live_set_attempt))->'questions'), 44,
  'DEV-598: scoped completed-set detail returns the entire frozen 44-question sequence');
SELECT throws_ok($$SELECT public.ucat_live_tutor_progress_set_detail('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001', (SELECT (attempt->>'id')::uuid FROM live_set_attempt))$$,
  '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: unassigned tutors cannot read scoped completed-set details');
SELECT throws_ok($$SELECT public.ucat_live_tutor_progress_set_detail('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000006', (SELECT (attempt->>'id')::uuid FROM live_set_attempt))$$,
  '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: off-roster students cannot be inspected through scoped set detail');
SELECT throws_ok($$SELECT public.ucat_live_tutor_progress_set_detail('00000000-0000-0000-0000-000000000010', (SELECT id FROM created_online_session), '10000000-0000-0000-0000-000000000001', (SELECT (attempt->>'id')::uuid FROM live_set_attempt))$$,
  '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: another session does not authorize completed-set detail');
SELECT throws_ok($$SELECT public.ucat_live_tutor_progress_set_detail('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000002', (SELECT (attempt->>'id')::uuid FROM live_set_attempt))$$,
  'PT409', 'Set attempt unavailable', 'DEV-598: a rostered student cannot expose another student’s completed set');
INSERT INTO public.student_practice_sessions (id, student_id, ucat_section_id, section_key, score_points, total_points, question_count, started_at, completed_at)
SELECT 'a5980000-0000-4000-8000-000000000091', '10000000-0000-0000-0000-000000000001', id, 'verbal_reasoning', 3, 4, 4, now() - interval '4 minutes', now() FROM public.ucat_sections WHERE section_number = 1;
INSERT INTO public.student_practice_sessions (id, student_id, ucat_section_id, section_key, score_points, total_points, question_count, started_at, completed_at)
SELECT 'a5980000-0000-4000-8000-000000000092', '10000000-0000-0000-0000-000000000002', id, 'verbal_reasoning', 2, 4, 4, now() - interval '4 minutes', now() FROM public.ucat_sections WHERE section_number = 1;
SELECT is((SELECT entry->>'scorePoints' FROM jsonb_array_elements(public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001')->'practiceAttempts') entry WHERE entry->>'id' = 'a5980000-0000-4000-8000-000000000091'), '3',
  'DEV-598: scoped section history includes the assigned student’s completed practice score');
SELECT ok(NOT jsonb_path_exists(public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001'), '$.practiceAttempts[*] ? (@.id == "a5980000-0000-4000-8000-000000000092")'),
  'DEV-598: scoped section history excludes another student’s completed practice');
DELETE FROM public.student_practice_sessions WHERE id IN ('a5980000-0000-4000-8000-000000000091', 'a5980000-0000-4000-8000-000000000092');
SELECT is((SELECT (entry->'section'->>'correctScore')::integer FROM jsonb_array_elements(public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001')->'sectionSummaries') entry WHERE (entry->'section'->>'sectionNumber')::integer = 1),
  1, 'DEV-598: overall progress counts the completed live question score');
CREATE TEMP TABLE scoped_sjt_question AS SELECT question.id, question.question_stem_id, stem.section_id, stem.question_stem_category_id
  FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id
  WHERE question.answer_scheme = 'situational_judgement_rating' AND question.deleted_at IS NULL AND stem.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.student_ucat_question_progress progress WHERE progress.student_id = '10000000-0000-0000-0000-000000000001' AND progress.question_id = question.id)
  ORDER BY question.id LIMIT 1;
INSERT INTO public.student_ucat_question_progress (student_id, question_id, question_stem_id, section_id, category_id, answer_scheme, best_score, best_attempted_at)
  SELECT '10000000-0000-0000-0000-000000000001', id, question_stem_id, section_id, question_stem_category_id, 'situational_judgement_rating', 0.5, now() FROM scoped_sjt_question;
SELECT is((SELECT (entry->'section'->>'correctScore')::numeric FROM jsonb_array_elements(public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001')->'sectionSummaries') entry WHERE entry->'section'->>'sectionId' = (SELECT section_id::text FROM scoped_sjt_question)),
  0.5::numeric, 'DEV-598: scoped Progress preserves half-credit situational judgement results');
DELETE FROM public.student_ucat_question_progress WHERE student_id = '10000000-0000-0000-0000-000000000001' AND question_id IN (SELECT id FROM scoped_sjt_question);
SELECT is((SELECT scoring_model_version FROM public.student_question_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)),
  'test-model', 'DEV-598: the completed attempt retains its scoring model version');
SELECT is((SELECT count(*) FROM public.student_question_attempts WHERE student_question_set_attempt_id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)),
  44::bigint, 'DEV-598: completed live work publishes every question for progress');
SELECT is(public.count_submitted_attempts_today('10000000-0000-0000-0000-000000000001', 'Australia/Adelaide'),
  (SELECT count + 1 FROM live_practice_credit_baseline), 'DEV-598: the answered live question counts towards a practice-day discount without counting blank answers');
SELECT is((SELECT score FROM public.student_question_attempts WHERE student_question_set_attempt_id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)
  AND question_id = (SELECT question_id FROM live_single_choice)), 1::numeric, 'DEV-598: the published question carries its recorded score');
SELECT is(public.ucat_live_student_record_score((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM completed_live_block), 1, 44, (SELECT scores FROM live_question_scores), 310, 'test-model')->>'score_points',
  '1', 'DEV-598: recording the same completed result is idempotent');
SELECT throws_ok($$SELECT public.ucat_live_student_record_score((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'),
  '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), 2, 44, (SELECT scores FROM live_question_scores), 310, 'test-model')$$,
  'PT409', 'The live score is already recorded', 'DEV-598: a recorded score cannot be replaced');
SELECT is((SELECT attempt_id FROM public.ucat_active_exam_attempts WHERE student_id = '10000000-0000-0000-0000-000000000001'),
  (SELECT id FROM live_self_study), 'DEV-598: recording a live score preserves the self-study attempt');
DELETE FROM public.student_subscriptions WHERE stripe_subscription_id = 'sub_dev686_completed_fixture';
SELECT ok(NOT EXISTS (SELECT 1 FROM public.students_online_access_manual access JOIN public.subjects subject ON subject.id = access.subject_id WHERE access.student_id = '10000000-0000-0000-0000-000000000001' AND subject.name = 'UCAT')
  AND NOT EXISTS (SELECT 1 FROM public.student_subscriptions subscription JOIN public.subjects subject ON subject.id = subscription.subject_id WHERE subscription.student_id = '10000000-0000-0000-0000-000000000001' AND subject.name = 'UCAT' AND subscription.status IN ('trialing', 'active', 'past_due'))
  AND NOT EXISTS (SELECT 1 FROM public.classes_students enrollment JOIN public.classes class ON class.id = enrollment.class_id JOIN public.subjects subject ON subject.id = class.subject_id WHERE enrollment.student_id = '10000000-0000-0000-0000-000000000001' AND enrollment.unenrolled_at IS NULL AND subject.name = 'UCAT'),
  'The session-only Progress fixture has no other UCAT access');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_completed_attempts WHERE live_session_id = '50000000-0000-0000-0000-000000000005'),
  1::bigint, 'DEV-598: a student can identify their completed session attempt');
SELECT is(public.get_student_ucat_section_progress_summary(1)#>>'{section,sectionNumber}', '1',
  'DEV-598: a session-only student can open the completed section progress');
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_completed_attempts WHERE live_session_id = '50000000-0000-0000-0000-000000000005'),
  0::bigint, 'DEV-598: a student cannot identify another student’s session attempt');
RESET ROLE;
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_start_set(uuid,uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_student_set_content(uuid,uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_student_save_single_choice(uuid,uuid,uuid,uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_student_move_question(uuid,uuid,uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_student_finish_set(uuid,uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_student_score_input(uuid,uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_student_record_score(uuid,uuid,uuid,numeric,numeric,jsonb,numeric,text)', 'EXECUTE'),
  'DEV-598: only the service can start a live set attempt, read its content or save its answers');
INSERT INTO public.ucat_live_legacy_session_archive (session_id)
VALUES ('50000000-0000-0000-0000-000000000005');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_legacy_session_archive WHERE session_id = '50000000-0000-0000-0000-000000000005'), 1::bigint,
  'DEV-598: an assigned student can find the old resource-only session in the archive');
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_legacy_session_archive WHERE session_id = '50000000-0000-0000-0000-000000000005'), 0::bigint,
  'DEV-598: an unassigned student cannot discover another student’s archived session');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
INSERT INTO public.sessions_students (session_id, student_id)
VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000003');
SELECT lives_ok(
  $$SELECT public.ucat_live_student_join((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000003'), '50000000-0000-0000-0000-000000000005')$$,
  'DEV-598: a student added during teaching can join the started room'
);
SELECT is(
  public.ucat_live_student_state((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000003'), '50000000-0000-0000-0000-000000000005')->>'active_block_id',
  (SELECT active_block_id::text FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  'DEV-598: a late student joins the currently active block'
);
SELECT is(public.ucat_live_call_mode('10000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000005', 'student'), true,
  'DEV-598: a present assigned student can detect an online session');
SELECT ok(jsonb_path_exists(public.ucat_live_waiting_roster('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005'), '$[*] ? (@.id == "10000000-0000-0000-0000-000000000003" && @.role == "student" && @.present == true)'),
  'DEV-598: a present assigned tutor can see a newly joined student in the waiting roster');
UPDATE public.ucat_live_student_presence SET last_seen_at = now() - interval '36 seconds' WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000003';
SELECT ok(jsonb_path_exists(public.ucat_live_waiting_roster('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005'), '$[*] ? (@.id == "10000000-0000-0000-0000-000000000003" && @.present == false)'),
  'DEV-598: stale student presence no longer appears joined');
UPDATE public.ucat_live_student_presence SET last_seen_at = now() WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000003';
SELECT throws_ok($$SELECT public.ucat_live_waiting_roster('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005')$$,
  '42501', 'Not present in this UCAT session', 'DEV-598: another tutor cannot read the waiting roster');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_waiting_roster(uuid,uuid)', 'EXECUTE'), 'DEV-598: browsers cannot invoke the privileged waiting roster reader');
DELETE FROM public.sessions_students WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001';
SELECT throws_ok($$SELECT public.ucat_live_tutor_progress('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001')$$,
  '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: removing a student immediately revokes scoped overall progress');
SELECT throws_ok(
  $$SELECT public.ucat_live_student_state((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005')$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: removing a student revokes live room reads immediately'
);
SELECT throws_ok($$SELECT public.ucat_live_media_actor('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', 'student')$$, '42501', 'Not present in this UCAT session', 'DEV-598: removing a student prevents new call authorization');
SELECT throws_ok($$SELECT public.ucat_live_call_mode('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', 'student')$$, '42501', 'Not present in this UCAT session', 'DEV-598: a removed student cannot read call mode');
SELECT ok((SELECT revoked_at IS NOT NULL FROM public.ucat_live_call_identities WHERE id = (SELECT id FROM student_call_identity)), 'DEV-598: roster removal records the participant identity for ejection');
CREATE TEMP TABLE student_call_ejection AS SELECT * FROM public.ucat_live_call_claim_ejections(20);
SELECT is((SELECT identity_id FROM student_call_ejection), (SELECT id FROM student_call_identity), 'DEV-598: ejection claims target the removed participant identity');
SELECT is((SELECT room_name FROM student_call_ejection), 'ucat-a5980000-0000-4000-8000-000000000020', 'DEV-598: ejection claims identify the session call room');
SELECT throws_ok($$SELECT public.ucat_live_call_complete_ejection((SELECT id FROM student_call_identity), 'a5980000-0000-4000-8000-000000000099')$$, 'PT409', 'Call ejection lease unavailable', 'DEV-598: a stale worker cannot acknowledge another ejection lease');
SELECT public.ucat_live_call_complete_ejection((SELECT id FROM student_call_identity), (SELECT lease_token FROM student_call_ejection));
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.ucat_live_student_join(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_student_state(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.ucat_live_student_leave(uuid,uuid)', 'EXECUTE'),
  'DEV-598: browsers cannot invoke privileged student room commands directly'
);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  3::bigint, 'DEV-598: the assigned tutor can read the started blocks'
);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_session_state WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  0::bigint, 'DEV-598: an unassigned tutor cannot read the room state'
);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_session_attachments WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  0::bigint, 'DEV-598: another tutor cannot read the session preparation'
);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  0::bigint, 'DEV-598: another tutor cannot read the session blocks'
);
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_session_state WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  0::bigint, 'DEV-598: a student cannot read the tutor room state facade'
);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_lessons),
  0::bigint, 'DEV-598: a student cannot read the tutor Lesson library'
);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_session_attachments WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  0::bigint, 'DEV-598: a student cannot read tutor preparation'
);
SELECT is(
  (SELECT count(*) FROM public.vtutor_ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005'),
  0::bigint, 'DEV-598: a student cannot read the tutor session facade'
);
RESET ROLE;

UPDATE public.ucat_skill_trainer_items SET approval_status = 'approved' WHERE id = 'b1000001-0000-4000-8000-000000000011';
UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1) WHERE id = '50000000-0000-0000-0000-000000000001';
SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', jsonb_build_array(
  jsonb_build_object('resource_kind', 'skill-trainer', 'resource_id', 'a1000001-0000-4000-8000-000000000001'),
  jsonb_build_object('resource_kind', 'skill-trainer', 'resource_id', 'a1000001-0000-4000-8000-000000000001'),
  jsonb_build_object('resource_kind', 'skill-trainer', 'resource_id', 'a1000001-0000-4000-8000-000000000001')));
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001');
SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001');
CREATE TEMP TABLE trainer_order AS
SELECT id, position, trainer_item_ids FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000001';
SELECT is((SELECT count(*) FROM trainer_order), 3::bigint, 'DEV-598: repeated trainers have distinct live blocks');
SELECT ok((SELECT bool_and(cardinality(trainer_item_ids) >= 2) FROM trainer_order), 'DEV-598: each trainer block captures its approved question selection at Start');
INSERT INTO public.sessions_students(session_id, student_id) VALUES ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001') ON CONFLICT DO NOTHING;
DELETE FROM public.sessions_students WHERE session_id = '50000000-0000-0000-0000-000000000001' AND student_id = '10000000-0000-0000-0000-000000000006';
SELECT public.ucat_live_student_join('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001');
SELECT is((SELECT array_agg((item->>'id')::uuid ORDER BY ordinality) FROM jsonb_array_elements(public.ucat_live_student_trainer_content('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0))->'items') WITH ORDINALITY AS items(item, ordinality)),
  (SELECT trainer_item_ids FROM trainer_order WHERE position = 0), 'DEV-598: the student receives the active occurrence’s ordered trainer queue');
SELECT throws_ok($$SELECT public.ucat_live_student_trainer_content('10000000-0000-0000-0000-000000000006', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0))$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned student cannot read the trainer queue');
SELECT throws_ok($$SELECT public.ucat_live_student_trainer_content('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 1))$$,
  'PT409', 'This trainer is not active', 'DEV-598: the student cannot read a different occurrence’s queue');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_trainer_content(uuid,uuid,uuid)', 'EXECUTE'), 'DEV-598: student trainer content requires the authorized server route');
CREATE TEMP TABLE trainer_state_fixture AS SELECT jsonb_build_object('attempt', jsonb_build_object('score', 0, 'current_item_index', 1, 'started_at', now() - interval '2 minutes', 'completed_at', NULL, 'ends_at', now() + interval '1 hour'), 'isCompleted', false) AS initial;
SELECT is(public.ucat_live_student_trainer_start('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), (SELECT initial FROM trainer_state_fixture))->'attempt'->>'score', '0', 'DEV-598: the student starts a separate trainer occurrence');
SELECT is(public.ucat_live_student_trainer_save('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), 0, jsonb_set((SELECT initial FROM trainer_state_fixture), '{attempt,score}', '10'::jsonb))->'attempt'->>'score', '10', 'DEV-598: a trainer answer can save its new state');
SELECT is(public.ucat_live_student_trainer_start('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), (SELECT initial FROM trainer_state_fixture))->'attempt'->>'score', '10', 'DEV-598: rejoining restores the saved trainer state');
SELECT is(public.ucat_live_tutor_trainer_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), '10000000-0000-0000-0000-000000000001')->>'score', '10', 'DEV-598: the present tutor can inspect the saved trainer score');
SELECT is(public.ucat_live_tutor_trainer_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), '10000000-0000-0000-0000-000000000001')->>'itemsCompleted', '1', 'DEV-598: the tutor can inspect the completed trainer item count');
SELECT is((SELECT count(*) FROM jsonb_object_keys(public.ucat_live_tutor_trainer_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), '10000000-0000-0000-0000-000000000001'))), 5::bigint, 'DEV-598: trainer detail does not return the private attempt state');
SELECT throws_ok($$SELECT public.ucat_live_tutor_trainer_review('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), '10000000-0000-0000-0000-000000000001')$$, '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot inspect trainer work');
SELECT throws_ok($$SELECT public.ucat_live_tutor_trainer_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), '10000000-0000-0000-0000-000000000006')$$, '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: the tutor cannot inspect an off-roster trainer attempt');
SELECT throws_ok($$SELECT public.ucat_live_tutor_trainer_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 1), '10000000-0000-0000-0000-000000000001')$$, 'PT409', 'Trainer attempt unavailable', 'DEV-598: one trainer occurrence cannot expose another occurrence’s attempt');
INSERT INTO public.sessions_students(session_id, student_id) VALUES ('50000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000006');
SELECT throws_ok($$SELECT public.ucat_live_tutor_trainer_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), '10000000-0000-0000-0000-000000000006')$$, 'PT409', 'Trainer attempt unavailable', 'DEV-598: another rostered student cannot expose an existing trainer attempt');
DELETE FROM public.sessions_students WHERE session_id = '50000000-0000-0000-0000-000000000001' AND student_id = '10000000-0000-0000-0000-000000000006';
UPDATE public.ucat_live_session_presence SET last_seen_at = now() - interval '1 minute' WHERE session_id = '50000000-0000-0000-0000-000000000001';
SELECT throws_ok($$SELECT public.ucat_live_tutor_trainer_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), '10000000-0000-0000-0000-000000000001')$$, '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: an absent tutor cannot inspect a live trainer attempt');
UPDATE public.ucat_live_sessions SET ended_at = now() WHERE session_id = '50000000-0000-0000-0000-000000000001';
SELECT is(public.ucat_live_tutor_trainer_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), '10000000-0000-0000-0000-000000000001')->>'score', '10', 'DEV-598: an assigned tutor can inspect trainer work after End');
UPDATE public.ucat_live_sessions SET ended_at = NULL WHERE session_id = '50000000-0000-0000-0000-000000000001';
UPDATE public.ucat_live_session_presence SET last_seen_at = now() WHERE session_id = '50000000-0000-0000-0000-000000000001';
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_tutor_trainer_review(uuid,uuid,uuid,uuid)', 'EXECUTE'), 'DEV-598: browsers cannot invoke the trainer review directly');
SELECT throws_ok($$SELECT public.ucat_live_student_trainer_save('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), 0, (SELECT initial FROM trainer_state_fixture))$$, 'PT409', 'Trainer attempt changed', 'DEV-598: a stale trainer update cannot overwrite a newer answer');
SELECT throws_ok($$SELECT public.ucat_live_student_trainer_save('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 1), 0, (SELECT initial FROM trainer_state_fixture))$$, 'PT409', 'This trainer is not active', 'DEV-598: an inactive occurrence cannot accept trainer updates');
UPDATE public.ucat_live_student_trainer_attempts SET state = jsonb_set(state, '{attempt,ends_at}', to_jsonb(now() - interval '1 minute')) WHERE block_id = (SELECT id FROM trainer_order WHERE position = 0);
SELECT throws_ok($$SELECT public.ucat_live_student_trainer_save('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), 1, (SELECT initial FROM trainer_state_fixture))$$, 'PT409', 'Trainer attempt changed', 'DEV-598: a late trainer answer cannot save after the deadline');
SELECT is(public.ucat_live_student_trainer_save('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0), 1, jsonb_set((SELECT state FROM public.ucat_live_student_trainer_attempts WHERE block_id = (SELECT id FROM trainer_order WHERE position = 0)), '{isCompleted}', 'true'::jsonb))->>'isCompleted', 'true', 'DEV-598: expiration can persist after the deadline');
UPDATE public.ucat_skill_trainer_items SET is_active = false WHERE id = 'b1000001-0000-4000-8000-000000000011';
SELECT is(
  (SELECT array_agg((item->>'id')::uuid ORDER BY position) FROM jsonb_array_elements(public.ucat_live_block_trainer_preview(
    '00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0))) WITH ORDINALITY AS items(item, position)),
  (SELECT trainer_item_ids FROM trainer_order WHERE position = 0), 'DEV-598: the trainer block keeps the same ordered selection after the catalog changes'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_block_trainer_preview('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000001', (SELECT id FROM trainer_order WHERE position = 0))$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot inspect a trainer block'
);
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_block_trainer_preview(uuid,uuid,uuid)', 'EXECUTE'), 'DEV-598: browsers cannot invoke privileged trainer-block reads');
SELECT throws_ok(
  $$SELECT public.ucat_live_reorder_blocks('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000001', 0, ARRAY(SELECT id FROM trainer_order ORDER BY position))$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot edit live blocks'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_reorder_blocks('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', 0, ARRAY[(SELECT id FROM trainer_order WHERE position = 0), (SELECT id FROM trainer_order WHERE position = 0)])$$,
  '22023', 'Invalid session blocks', 'DEV-598: a block occurrence cannot be duplicated during editing'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_reorder_blocks('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', 0, ARRAY(SELECT id FROM trainer_order WHERE position > 0 ORDER BY position))$$,
  '22023', 'Invalid session blocks', 'DEV-598: a visited block cannot be removed from the room'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_reorder_blocks('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', -1, ARRAY(SELECT id FROM trainer_order ORDER BY position))$$,
  'PT409', 'Session has changed', 'DEV-598: stale live block edits are rejected'
);
SELECT lives_ok(
  $$SELECT public.ucat_live_reorder_blocks('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', 0, ARRAY(SELECT id FROM trainer_order ORDER BY CASE position WHEN 0 THEN 0 WHEN 1 THEN 2 ELSE 1 END))$$,
  'DEV-598: an assigned tutor can reorder upcoming live blocks'
);
SELECT is(
  (SELECT array_agg(id ORDER BY position) FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000001'),
  ARRAY(SELECT id FROM trainer_order ORDER BY CASE position WHEN 0 THEN 0 WHEN 1 THEN 2 ELSE 1 END),
  'DEV-598: the reordered upcoming occurrences persist in the selected order'
);
SELECT lives_ok(
  $$SELECT public.ucat_live_reorder_blocks('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', 1, ARRAY(SELECT id FROM trainer_order WHERE position <> 1 ORDER BY CASE position WHEN 0 THEN 0 ELSE 1 END))$$,
  'DEV-598: an assigned tutor can remove an upcoming live block'
);
SELECT is((SELECT count(*) FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000001'), 2::bigint, 'DEV-598: removing an upcoming block preserves the other occurrences');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_reorder_blocks(uuid,uuid,integer,uuid[])', 'EXECUTE'), 'DEV-598: browsers cannot invoke privileged live block edits');
SELECT throws_ok(
  $$SELECT public.ucat_live_append_placement('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000001', 2, jsonb_build_object('lesson_id', 'a5980000-0000-4000-8000-000000000001'))$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot add a live placement'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_append_placement('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', 1, jsonb_build_object('lesson_id', 'a5980000-0000-4000-8000-000000000001'))$$,
  'PT409', 'Session has changed', 'DEV-598: stale live additions are rejected'
);
UPDATE public.question_sets SET status = 'draft' WHERE id = (SELECT resource_id FROM public.ucat_live_lesson_resources WHERE lesson_id = 'a5980000-0000-4000-8000-000000000001' LIMIT 1);
SELECT throws_ok(
  $$SELECT public.ucat_live_append_placement('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', 2, jsonb_build_object('lesson_id', 'a5980000-0000-4000-8000-000000000001'))$$,
  '22023', 'Invalid session placement', 'DEV-598: a live addition cannot attach a Lesson with unavailable resources'
);
UPDATE public.question_sets SET status = 'published' WHERE id = (SELECT resource_id FROM public.ucat_live_lesson_resources WHERE lesson_id = 'a5980000-0000-4000-8000-000000000001' LIMIT 1);
SELECT lives_ok(
  $$SELECT public.ucat_live_append_placement('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000001', 2, jsonb_build_object('lesson_id', 'a5980000-0000-4000-8000-000000000001'))$$,
  'DEV-598: an assigned tutor can append a Lesson during teaching'
);
SELECT is((SELECT resource_id FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000001' AND position = 2),
  (SELECT resource_id FROM public.ucat_live_lesson_resources WHERE lesson_id = 'a5980000-0000-4000-8000-000000000001' LIMIT 1), 'DEV-598: the Lesson expands at the end of the live sequence');
SELECT is((SELECT count(*) FROM public.ucat_live_session_attachments WHERE session_id = '50000000-0000-0000-0000-000000000001'), 3::bigint, 'DEV-598: a live addition does not change preparation');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_append_placement(uuid,uuid,integer,jsonb)', 'EXECUTE'), 'DEV-598: browsers cannot invoke privileged live additions');

SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005');
SELECT public.ucat_live_call_reserve('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'a5980000-0000-4000-8000-000000000023', 'ucat-a5980000-0000-4000-8000-000000000023', now() + interval '4 hours');
SELECT throws_ok(
  $$SELECT public.ucat_live_end('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'))$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot end a room'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_end('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', -1)$$,
  'PT409', 'Session has changed', 'DEV-598: ending a room rejects a stale co-tutor revision'
);
SELECT throws_ok($$SELECT public.ucat_live_student_review('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: removal revokes the student’s session review access');
INSERT INTO public.sessions_students(session_id, student_id) VALUES ('50000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000001') ON CONFLICT DO NOTHING;
SELECT throws_ok($$SELECT public.ucat_live_call_identity('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', 'student', 'a5980000-0000-4000-8000-000000000020')$$, '42501', 'Not present in this UCAT session', 'DEV-598: a re-added student must rejoin before call authorization');
SELECT public.ucat_live_student_join('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005');
SELECT isnt(public.ucat_live_call_identity('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', 'student', 'a5980000-0000-4000-8000-000000000020'), (SELECT id FROM student_call_identity), 'DEV-598: a re-added student receives a fresh call identity');
SELECT throws_ok($$SELECT public.ucat_live_student_review('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')$$, 'PT409', 'This session has not ended', 'DEV-598: session review is available after End');
SELECT throws_ok($$SELECT public.ucat_live_tutor_set_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT block_id FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)), '10000000-0000-0000-0000-000000000001')$$, 'PT409', 'This session has not ended', 'DEV-598: tutor attempt review is available only after End');
SELECT lives_ok(
  $$SELECT public.ucat_live_end('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'))$$,
  'DEV-598: an assigned present tutor can end the live room'
);
SELECT throws_ok($$SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), 0)$$, 'PT409', 'Session has ended', 'DEV-598: an assigned tutor losing a move to End receives an ended conflict');
SELECT throws_ok($$SELECT public.ucat_live_reorder_blocks('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 0, ARRAY[]::uuid[])$$, 'PT409', 'Session has ended', 'DEV-598: an assigned tutor losing an edit to End receives an ended conflict');
SELECT throws_ok($$SELECT public.ucat_live_append_placement('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 0, '{}'::jsonb)$$, 'PT409', 'Session has ended', 'DEV-598: an assigned tutor losing an addition to End receives an ended conflict');
SELECT throws_ok($$SELECT public.ucat_live_end('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 0)$$, 'PT409', 'Session has ended', 'DEV-598: an assigned tutor losing End to another End receives an ended conflict');
SELECT throws_ok($$SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), 0)$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor remains forbidden after End');
SELECT throws_ok($$SELECT public.ucat_live_tutor_current_set('00000000-0000-0000-0000-000000000012', '50000000-0000-0000-0000-000000000005', (SELECT block_id FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)), '10000000-0000-0000-0000-000000000001')$$,
  'PT409', 'The live session is not active', 'DEV-598: live attempt details stop at End and use the ended review instead');
SELECT throws_ok($$SELECT public.ucat_live_media_actor('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', 'student')$$, 'PT409', 'Session call unavailable', 'DEV-598: End denies new call authorization');
SELECT is((SELECT count(*) FROM public.ucat_live_call_candidates WHERE session_id = '50000000-0000-0000-0000-000000000005' AND cleanup_requested_at IS NOT NULL), 3::bigint, 'DEV-598: End records cleanup for every room candidate');
CREATE TEMP TABLE call_cleanup_claims AS SELECT * FROM public.ucat_live_call_claim_cleanup(20);
SELECT is((SELECT count(*) FROM call_cleanup_claims), 3::bigint, 'DEV-598: a cleanup worker can claim each ended-session candidate once');
SELECT throws_ok($$SELECT public.ucat_live_call_complete_cleanup('a5980000-0000-4000-8000-000000000020', 'a5980000-0000-4000-8000-000000000099')$$, 'PT409', 'Call cleanup lease unavailable', 'DEV-598: stale cleanup workers cannot complete another worker’s lease');
SELECT public.ucat_live_call_mark_created('a5980000-0000-4000-8000-000000000023');
SELECT public.ucat_live_call_complete_cleanup('a5980000-0000-4000-8000-000000000023', (SELECT lease_token FROM call_cleanup_claims WHERE candidate_id = 'a5980000-0000-4000-8000-000000000023'));
SELECT ok((SELECT cleanup_completed_at IS NULL FROM public.ucat_live_call_candidates WHERE id = 'a5980000-0000-4000-8000-000000000023'), 'DEV-598: a create confirmed after cleanup began is retried instead of marked complete');
SELECT public.ucat_live_call_complete_cleanup('a5980000-0000-4000-8000-000000000020', (SELECT lease_token FROM call_cleanup_claims WHERE candidate_id = 'a5980000-0000-4000-8000-000000000020'));
SELECT ok((SELECT cleanup_completed_at IS NOT NULL FROM public.ucat_live_call_candidates WHERE id = 'a5980000-0000-4000-8000-000000000020'), 'DEV-598: a worker can record deletion for a confirmed room');
SELECT throws_ok($$SELECT public.ucat_live_call_publish('50000000-0000-0000-0000-000000000005', 'a5980000-0000-4000-8000-000000000022', 'ucat-a5980000-0000-4000-8000-000000000022', 'https://fixture.daily.co/ucat-a5980000-0000-4000-8000-000000000022', now() + interval '4 hours')$$, 'PT409', 'Session call unavailable', 'DEV-598: End prevents publication of a late-created room');
SELECT ok((SELECT ended_at IS NOT NULL FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'), 'DEV-598: End persists the room end time');
SELECT ok(jsonb_path_exists(public.ucat_live_student_review('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005'), '$[*] ? (@.resource_kind == "set" && @.completed == true && @.score == 1 && @.total == 44)'), 'DEV-598: session review includes the student’s completed set and score');
SELECT is(public.ucat_live_student_review('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005')->0->>'label', (SELECT set_content_snapshot->>'catalogName' FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)), 'DEV-598: review uses the attempt’s saved set name');
SELECT is(jsonb_array_length(public.ucat_live_student_set_review('10000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000005', (SELECT block_id FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)))->'questions'), 44, 'DEV-598: a completed set review includes the frozen question sequence');
SELECT is(jsonb_array_length(public.ucat_live_tutor_set_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT block_id FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)), '10000000-0000-0000-0000-000000000001')->'questions'), 44, 'DEV-598: an assigned tutor can review the completed frozen attempt');
SELECT throws_ok($$SELECT public.ucat_live_tutor_set_review('00000000-0000-0000-0000-000000000011', '50000000-0000-0000-0000-000000000005', (SELECT block_id FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)), '10000000-0000-0000-0000-000000000001')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: another tutor cannot review a student attempt');
SELECT throws_ok($$SELECT public.ucat_live_tutor_set_review('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT block_id FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)), '10000000-0000-0000-0000-000000000006')$$, '42501', 'Student not assigned to this UCAT session', 'DEV-598: a tutor cannot review an unassigned student');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_tutor_set_review(uuid,uuid,uuid,uuid)', 'EXECUTE'), 'DEV-598: tutor review is available only through the authorized route');
SELECT throws_ok($$SELECT public.ucat_live_student_set_review('10000000-0000-0000-0000-000000000006', '50000000-0000-0000-0000-000000000005', (SELECT block_id FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)))$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned student cannot read another student’s review');
SELECT throws_ok($$SELECT public.ucat_live_student_set_review('10000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000005', (SELECT block_id FROM public.ucat_live_student_set_attempts WHERE id = ((SELECT attempt->>'id' FROM live_set_attempt)::uuid)))$$, 'PT409', 'No set attempt for this block', 'DEV-598: another assigned student cannot read this student’s set review');
SELECT throws_ok($$SELECT public.ucat_live_student_review('10000000-0000-0000-0000-000000000006', '50000000-0000-0000-0000-000000000005')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: another student cannot read session review');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_review(uuid,uuid)', 'EXECUTE'), 'DEV-598: session review is accessed through the authorized server route');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_session_review WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001' AND completed AND score = 1), 1::bigint, 'DEV-598: assigned tutor can review the completed student set');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_session_review WHERE session_id = '50000000-0000-0000-0000-000000000005'), 0::bigint, 'DEV-598: another tutor cannot read session review');
RESET ROLE;
SELECT throws_ok(
  $$SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = '50000000-0000-0000-0000-000000000005' ORDER BY position LIMIT 1), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = '50000000-0000-0000-0000-000000000005'))$$,
  'PT409', 'Session has ended', 'DEV-598: even a current revision cannot move blocks after End'
);
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_end(uuid,uuid,integer)', 'EXECUTE'), 'DEV-598: browsers cannot invoke the privileged End command');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
CREATE TEMP TABLE live_placement_stem AS
SELECT public.tutor_ucat_upsert_question_stem_bundle(NULL,
  'd777da9c-e74c-4ff2-9d45-93f93e60f73a', '24df84c6-47d7-45d3-a255-e32d23c20eef',
  '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Every nurse at the clinic wears a uniform. Sara is a nurse at the clinic."}]}]}'::jsonb,
  'public', jsonb_build_array(jsonb_build_object('index', 1,
    'question_text', '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"For each conclusion, decide whether it follows."}]}]}'::jsonb,
    'response_type', 'drag_and_drop', 'answer_scheme', 'decision_making_binary_placement', 'tag_ids', '[]'::jsonb,
    'answer_options', (SELECT jsonb_agg(jsonb_build_object('index', ordinal,
      'answer_text', jsonb_build_object('type','doc','content',jsonb_build_array(jsonb_build_object('type','paragraph','content',jsonb_build_array(jsonb_build_object('type','text','text', conclusion))))),
      'answer_key_value', CASE WHEN ordinal = 1 THEN 'yes' ELSE 'no' END) ORDER BY ordinal)
      FROM (VALUES (1,'Sara wears a uniform.'), (2,'Every person wearing a uniform is a nurse.'), (3,'Sara works at another clinic.'), (4,'No nurse wears a uniform.'), (5,'Every clinic employee is a nurse.')) AS options(ordinal, conclusion)))),
  'individual', NULL) AS id;
UPDATE public.question_stems SET status = 'published' WHERE id = (SELECT id FROM live_placement_stem);
CREATE TEMP TABLE live_placement_set AS
SELECT item.id FROM public.question_sets item JOIN public.ucat_sections section ON section.id = item.section_id
WHERE item.status = 'published' AND item.deleted_at IS NULL AND section.section_number = 2 ORDER BY item.id LIMIT 1;
INSERT INTO public.question_stems_question_sets (question_stem_id, question_set_id, index)
SELECT (SELECT id FROM live_placement_stem), id, 9999 FROM live_placement_set;
CREATE TEMP TABLE live_placement_fixture AS
SELECT question.id AS question_id, option.id AS option_id, question.answer_scheme AS scheme, (SELECT id FROM live_placement_set) AS set_id
FROM public.ucat_questions question JOIN public.question_answer_options option ON option.question_id = question.id
WHERE question.question_stem_id = (SELECT id FROM live_placement_stem) AND question.deleted_at IS NULL AND option.deleted_at IS NULL
ORDER BY option.index LIMIT 1;
SELECT is((SELECT count(*) FROM live_placement_fixture WHERE set_id IS NOT NULL), 1::bigint, 'A published Decision Making set contains the authored placement fixture');
INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status)
SELECT 'a5980000-0000-4000-8000-000000000007', class_id, subject_id, type, start_at + interval '30 days', end_at + interval '30 days', status
FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff (session_id, staff_id, type)
VALUES ('a5980000-0000-4000-8000-000000000007', '00000000-0000-0000-0000-000000000010', 'MAIN_TUTOR');
INSERT INTO public.sessions_students (session_id, student_id)
VALUES ('a5980000-0000-4000-8000-000000000007', '10000000-0000-0000-0000-000000000001');
SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000007',
  jsonb_build_array(jsonb_build_object('resource_kind', 'set', 'resource_id', (SELECT set_id FROM live_placement_fixture))));
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000007');
SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000007');
SELECT public.ucat_live_student_join((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), 'a5980000-0000-4000-8000-000000000007');
SELECT public.ucat_live_student_start_set((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), 'a5980000-0000-4000-8000-000000000007',
  (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000007'));
SELECT is(public.ucat_live_student_save_placement((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), 'a5980000-0000-4000-8000-000000000007',
  (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000007'), (SELECT question_id FROM live_placement_fixture),
  jsonb_build_object((SELECT option_id::text FROM live_placement_fixture), CASE (SELECT scheme FROM live_placement_fixture) WHEN 'decision_making_binary_placement' THEN 'yes' ELSE 'most' END))
  ->'responses'->((SELECT question_id FROM live_placement_fixture)::text)->'placements'->>((SELECT option_id FROM live_placement_fixture)::text),
  CASE (SELECT scheme FROM live_placement_fixture) WHEN 'decision_making_binary_placement' THEN 'yes' ELSE 'most' END,
  'DEV-598: a live student can save a placement response for the active set');
SELECT throws_ok(
  $$SELECT public.ucat_live_student_save_placement((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), 'a5980000-0000-4000-8000-000000000007',
    (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000007'), (SELECT question_id FROM live_placement_fixture),
    jsonb_build_object((SELECT option_id::text FROM live_placement_fixture), 'invalid'))$$,
  '22023', 'Invalid set response', 'DEV-598: invalid placement tokens cannot be saved');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_save_placement(uuid,uuid,uuid,uuid,jsonb)', 'EXECUTE'),
  'DEV-598: browsers cannot invoke privileged live placement writes');
UPDATE public.question_answer_options SET deleted_at = now() WHERE id = (SELECT option_id FROM live_placement_fixture);
UPDATE public.ucat_questions SET deleted_at = now() WHERE id = (SELECT question_id FROM live_placement_fixture);
SELECT is(public.ucat_live_student_move_question((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), 'a5980000-0000-4000-8000-000000000007', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000007'), (SELECT question_id FROM live_placement_fixture))->>'current_question_id', (SELECT question_id::text FROM live_placement_fixture), 'DEV-598: a student can navigate to a frozen set question after its catalog entry is removed');
SELECT is(public.ucat_live_student_save_placement((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), 'a5980000-0000-4000-8000-000000000007', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000007'), (SELECT question_id FROM live_placement_fixture), jsonb_build_object((SELECT option_id::text FROM live_placement_fixture), 'yes'))->'responses'->((SELECT question_id FROM live_placement_fixture)::text)->'placements'->>((SELECT option_id FROM live_placement_fixture)::text), 'yes', 'DEV-598: a student can answer a frozen set option after its catalog entry is removed');
UPDATE public.ucat_questions SET deleted_at = NULL WHERE id = (SELECT question_id FROM live_placement_fixture);
UPDATE public.question_answer_options SET deleted_at = NULL WHERE id = (SELECT option_id FROM live_placement_fixture);
SELECT public.ucat_live_end('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000007', (SELECT revision FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000007'));
SELECT ok(jsonb_path_exists(public.ucat_live_student_review('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000007'), '$[*] ? (@.resource_kind == "set" && @.completed == false && @.answered == 1 && @.score == null)'), 'DEV-598: session review retains partial placement work without calling it complete');
SELECT is(jsonb_array_length(public.ucat_live_student_set_review('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000007', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000007'))->'questions'), 1, 'DEV-598: partial review contains only the question the student answered');
SELECT is(jsonb_array_length(public.ucat_live_tutor_set_review('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000007', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000007'), '10000000-0000-0000-0000-000000000001')->'questions'), 1, 'DEV-598: tutor partial review exposes only the answered question');
SELECT is((SELECT count(*) FROM public.student_question_set_attempts WHERE live_session_id = 'a5980000-0000-4000-8000-000000000007'), 0::bigint, 'DEV-598: partial live attempts do not enter completed Progress history');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_completed_attempts WHERE live_session_id = 'a5980000-0000-4000-8000-000000000007'), 0::bigint, 'DEV-598: partial live attempts have no Progress Session marker');
RESET ROLE;
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', (SELECT id FROM created_online_session));
SELECT is(public.ucat_live_call_mode('00000000-0000-0000-0000-000000000010', (SELECT id FROM created_online_session), 'tutor'), true, 'DEV-598: a present assigned tutor can detect an online session');
UPDATE public.ucat_live_session_delivery SET online = false WHERE session_id = (SELECT id FROM created_online_session);
SELECT is(public.ucat_live_call_mode('00000000-0000-0000-0000-000000000010', (SELECT id FROM created_online_session), 'tutor'), false, 'DEV-598: an in-person session does not request a video call');
UPDATE public.ucat_live_session_delivery SET online = true WHERE session_id = (SELECT id FROM created_online_session);
SELECT throws_ok($$SELECT public.ucat_live_call_mode('00000000-0000-0000-0000-000000000011', (SELECT id FROM created_online_session), 'tutor')$$, '42501', 'Not present in this UCAT session', 'DEV-598: another tutor cannot read session delivery mode');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_call_mode(uuid,uuid,text)', 'EXECUTE'), 'DEV-598: browsers cannot invoke the privileged call-mode reader');
SELECT public.ucat_live_call_reserve('00000000-0000-0000-0000-000000000010', (SELECT id FROM created_online_session), 'tutor', 'a5980000-0000-4000-8000-000000000040', 'ucat-a5980000-0000-4000-8000-000000000040', now() + interval '4 hours');
SELECT public.ucat_live_call_mark_created('a5980000-0000-4000-8000-000000000040');
SELECT public.ucat_live_call_publish((SELECT id FROM created_online_session), 'a5980000-0000-4000-8000-000000000040', 'ucat-a5980000-0000-4000-8000-000000000040', 'https://fixture.daily.co/ucat-a5980000-0000-4000-8000-000000000040', now() + interval '4 hours');
UPDATE public.ucat_live_call_rooms SET expires_at = now() - interval '1 second' WHERE session_id = (SELECT id FROM created_online_session);
SELECT public.ucat_live_call_reserve('00000000-0000-0000-0000-000000000010', (SELECT id FROM created_online_session), 'tutor', 'a5980000-0000-4000-8000-000000000041', 'ucat-a5980000-0000-4000-8000-000000000041', now() + interval '4 hours');
SELECT public.ucat_live_call_mark_created('a5980000-0000-4000-8000-000000000041');
SELECT is(public.ucat_live_call_publish((SELECT id FROM created_online_session), 'a5980000-0000-4000-8000-000000000041', 'ucat-a5980000-0000-4000-8000-000000000041', 'https://fixture.daily.co/ucat-a5980000-0000-4000-8000-000000000041', now() + interval '4 hours')->>'id', 'a5980000-0000-4000-8000-000000000041', 'DEV-598: an expired call room can be replaced on rejoin');
SELECT ok((SELECT cleanup_requested_at IS NOT NULL FROM public.ucat_live_call_candidates WHERE id = 'a5980000-0000-4000-8000-000000000040'), 'DEV-598: replacing an expired room queues the old provider room for cleanup');
CREATE TEMP TABLE previous_room_call_identity AS SELECT public.ucat_live_call_identity('00000000-0000-0000-0000-000000000010', (SELECT id FROM created_online_session), 'tutor', 'a5980000-0000-4000-8000-000000000041') AS id;
UPDATE public.ucat_live_session_delivery SET online = false WHERE session_id = (SELECT id FROM created_online_session);
CREATE TEMP TABLE disabled_online_cleanup AS SELECT * FROM public.ucat_live_call_claim_cleanup(100);
SELECT ok(EXISTS (SELECT 1 FROM disabled_online_cleanup WHERE candidate_id = 'a5980000-0000-4000-8000-000000000041'), 'DEV-598: a disabled online session queues its call room for cleanup');
UPDATE public.ucat_live_session_delivery SET online = true WHERE session_id = (SELECT id FROM created_online_session);
SELECT is(public.ucat_live_call_ready('00000000-0000-0000-0000-000000000010', (SELECT id FROM created_online_session), 'tutor'), NULL::jsonb, 'DEV-598: a room queued for cleanup is not offered after online access returns');
SELECT public.ucat_live_call_reserve('00000000-0000-0000-0000-000000000010', (SELECT id FROM created_online_session), 'tutor', 'a5980000-0000-4000-8000-000000000042', 'ucat-a5980000-0000-4000-8000-000000000042', now() + interval '4 hours');
SELECT public.ucat_live_call_mark_created('a5980000-0000-4000-8000-000000000042');
SELECT is(public.ucat_live_call_publish((SELECT id FROM created_online_session), 'a5980000-0000-4000-8000-000000000042', 'ucat-a5980000-0000-4000-8000-000000000042', 'https://fixture.daily.co/ucat-a5980000-0000-4000-8000-000000000042', now() + interval '4 hours')->>'id', 'a5980000-0000-4000-8000-000000000042', 'DEV-598: renewed online access publishes a fresh room while old cleanup is in flight');
SELECT public.ucat_live_leave('00000000-0000-0000-0000-000000000010', (SELECT id FROM created_online_session));
CREATE TEMP TABLE previous_room_ejection AS SELECT * FROM public.ucat_live_call_claim_ejections(100);
SELECT is((SELECT room_name FROM previous_room_ejection WHERE identity_id = (SELECT id FROM previous_room_call_identity)), 'ucat-a5980000-0000-4000-8000-000000000041', 'DEV-598: a pending ejection targets the identity’s original room, not its replacement');
SELECT public.ucat_live_call_complete_cleanup('a5980000-0000-4000-8000-000000000041', (SELECT lease_token FROM disabled_online_cleanup WHERE candidate_id = 'a5980000-0000-4000-8000-000000000041'));
UPDATE public.ucat_live_call_identities SET eject_lease_until = now() - interval '1 second' WHERE id = (SELECT id FROM previous_room_call_identity);
CREATE TEMP TABLE cleaned_room_ejection AS SELECT * FROM public.ucat_live_call_claim_ejections(100);
SELECT is((SELECT room_name FROM cleaned_room_ejection WHERE identity_id = (SELECT id FROM previous_room_call_identity)), NULL::text, 'DEV-598: after confirmed room deletion a retry does not target the deleted room');
SELECT public.ucat_live_call_complete_ejection((SELECT id FROM previous_room_call_identity), (SELECT lease_token FROM cleaned_room_ejection WHERE identity_id = (SELECT id FROM previous_room_call_identity)));
SELECT ok((SELECT eject_completed_at IS NOT NULL FROM public.ucat_live_call_identities WHERE id = (SELECT id FROM previous_room_call_identity)), 'DEV-598: cleanup permits the queued ejection to finish without retrying the deleted room');
INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status)
SELECT 'a5980000-0000-4000-8000-000000000008', class_id, subject_id, type, start_at + interval '31 days', end_at + interval '31 days', status
FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff (session_id, staff_id, type) VALUES ('a5980000-0000-4000-8000-000000000008', '00000000-0000-0000-0000-000000000010', 'MAIN_TUTOR');
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000008', '10000000-0000-0000-0000-000000000001');
SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000008',
  jsonb_build_array(jsonb_build_object('resource_kind', 'question', 'resource_id', (SELECT question_id FROM live_placement_fixture)),
    jsonb_build_object('resource_kind', 'stem', 'resource_id', (SELECT id FROM live_placement_stem))));
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000008');
SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000008');
SELECT public.ucat_live_student_join('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008');
CREATE TEMP TABLE direct_question_attempt AS SELECT public.ucat_live_student_start_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008',
  (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008')) AS attempt;
SELECT is(jsonb_array_length((SELECT marking_snapshot FROM public.ucat_live_student_question_attempts WHERE id = ((SELECT attempt->>'id' FROM direct_question_attempt)::uuid))), 1,
  'DEV-598: a direct question starts with exactly its frozen question');
SELECT is(public.ucat_live_student_start_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008',
  (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'))->>'id', (SELECT attempt->>'id' FROM direct_question_attempt),
  'DEV-598: restarting the same direct question restores its occurrence');
SELECT ok(NOT ((SELECT attempt FROM direct_question_attempt) ? 'marking_snapshot'), 'DEV-598: starting a direct question does not expose marking keys');
CREATE TEMP TABLE direct_question_content AS SELECT public.ucat_live_student_questions_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008')) AS content;
SELECT is((SELECT content->0->'questions'->0->>'id' FROM direct_question_content), (SELECT question_id::text FROM live_placement_fixture), 'DEV-598: a direct question exposes its frozen student content');
SELECT ok(NOT ((SELECT content->0->'questions'->0->'answer_options'->0 FROM direct_question_content) ? 'answer_key_value'), 'DEV-598: direct-question student content excludes the answer key');
SELECT throws_ok($$SELECT public.ucat_live_student_save_question_response('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), (SELECT question_id FROM live_placement_fixture), jsonb_build_object('kind', 'placement', 'placements', jsonb_build_object((SELECT option_id::text FROM live_placement_fixture), 'invalid')))$$, '22023', 'Invalid question response', 'DEV-598: direct questions reject invalid placement tokens');
SELECT is(public.ucat_live_student_save_question_response('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), (SELECT question_id FROM live_placement_fixture), jsonb_build_object('kind', 'placement', 'placements', jsonb_build_object((SELECT option_id::text FROM live_placement_fixture), 'yes')))->'responses'->((SELECT question_id::text FROM live_placement_fixture))->'placements'->>((SELECT option_id::text FROM live_placement_fixture)), 'yes', 'DEV-598: an assigned student can save a direct-question placement');
SELECT is(public.ucat_live_student_start_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'))->'responses'->((SELECT question_id::text FROM live_placement_fixture))->'placements'->>((SELECT option_id::text FROM live_placement_fixture)), 'yes', 'DEV-598: restarting a direct question restores the saved response');
SELECT is(public.ucat_live_student_state('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008')->'current_attempt'->'responses'->((SELECT question_id::text FROM live_placement_fixture))->'placements'->>((SELECT option_id::text FROM live_placement_fixture)), 'yes', 'DEV-598: rejoining restores the active direct-question response');
SELECT throws_ok($$SELECT public.ucat_live_student_questions_content('10000000-0000-0000-0000-000000000003', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'))$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: another student cannot read direct-question content');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_save_question_response(uuid,uuid,uuid,uuid,jsonb)', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.ucat_live_student_questions_content(uuid,uuid,uuid)', 'EXECUTE'), 'DEV-598: browsers cannot invoke direct-question content or response commands');
SELECT throws_ok($$SELECT public.ucat_live_student_start_questions('10000000-0000-0000-0000-000000000003', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'))$$,
  '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned student cannot start a direct question');
SELECT throws_ok($$SELECT public.ucat_live_student_start_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = 'a5980000-0000-4000-8000-000000000008' AND position = 1))$$,
  'PT409', 'This block is not active', 'DEV-598: an upcoming stem cannot start early');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_start_questions(uuid,uuid,uuid)', 'EXECUTE'), 'DEV-598: browsers cannot invoke privileged direct-question starts');
SELECT throws_ok($$SELECT public.ucat_live_student_questions_marking('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'))$$, 'PT409', 'These questions are not complete', 'DEV-598: direct-question marking keys are unavailable before completion');
SELECT is(public.ucat_live_student_move_direct_question('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), (SELECT question_id FROM live_placement_fixture))->>'current_question_id', (SELECT question_id::text FROM live_placement_fixture), 'DEV-598: a direct-question position is saved');
SELECT throws_ok($$SELECT public.ucat_live_student_move_direct_question('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), '00000000-0000-0000-0000-000000000099')$$, '22023', 'Invalid question', 'DEV-598: a student cannot move outside the frozen direct-question occurrence');
SELECT public.ucat_live_student_save_question_response('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), (SELECT question_id FROM live_placement_fixture), jsonb_build_object('kind', 'placement', 'placements', (SELECT jsonb_object_agg(option.id::text, CASE option.index WHEN 1 THEN 'yes' ELSE 'no' END) FROM public.question_answer_options option WHERE option.question_id = (SELECT question_id FROM live_placement_fixture) AND option.index <= 3)));
SELECT is((public.ucat_live_student_state('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008')->'current_attempt'->>'score_pending')::boolean, true, 'DEV-598: a direct-question answer needing a score is retried after rejoin');
SELECT is(public.ucat_live_student_questions_record_current_score('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), '{}'::jsonb, 0, 0), false, 'DEV-598: stale direct-question scoring cannot replace a newer response');
SELECT is(public.ucat_live_student_questions_record_current_score('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), (SELECT responses FROM public.ucat_live_student_question_attempts WHERE id = ((SELECT attempt->>'id' FROM direct_question_attempt)::uuid)), 1, 0), true, 'DEV-598: current direct-question partial credit is recorded against the saved response');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is((SELECT answered_count FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = 'a5980000-0000-4000-8000-000000000008' AND student_id = '10000000-0000-0000-0000-000000000001'), 1::bigint, 'DEV-598: tutor progress includes the answered direct question');
SELECT is((SELECT correct_count FROM public.vtutor_ucat_live_student_set_progress WHERE session_id = 'a5980000-0000-4000-8000-000000000008' AND student_id = '10000000-0000-0000-0000-000000000001'), 0, 'DEV-598: partial placement credit is not counted as fully correct');
RESET ROLE;
SELECT is(jsonb_array_length(public.ucat_live_tutor_current_questions('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), '10000000-0000-0000-0000-000000000001')->'questions'), 1, 'DEV-598: an assigned present tutor can review the answered direct question');
SELECT throws_ok($$SELECT public.ucat_live_tutor_current_questions('00000000-0000-0000-0000-000000000011', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), '10000000-0000-0000-0000-000000000001')$$, '42501', 'Student or tutor not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot read live direct-question work');
CREATE TEMP TABLE finished_direct_question AS SELECT public.ucat_live_student_finish_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008')) AS attempt;
SELECT is(public.ucat_live_student_finish_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'))->>'completed_at', (SELECT attempt->>'completed_at' FROM finished_direct_question), 'DEV-598: finishing direct questions is idempotent');
SELECT is(jsonb_array_length(public.ucat_live_student_questions_marking('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'))->'marking_snapshot'), 1, 'DEV-598: the server can mark a completed direct-question attempt');
SELECT throws_ok($$SELECT public.ucat_live_student_save_question_response('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), (SELECT question_id FROM live_placement_fixture), jsonb_build_object('kind', 'placement', 'placements', '{}'::jsonb))$$, 'PT409', 'These questions are complete', 'DEV-598: a completed direct-question attempt cannot be changed');
SELECT throws_ok($$SELECT public.ucat_live_student_score_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), 1, 2, '{}'::jsonb)$$, '22023', 'Invalid question scores', 'DEV-598: direct-question publication requires a score for each frozen question');
DELETE FROM public.ucat_student_preparation_refresh_requests WHERE student_id = '10000000-0000-0000-0000-000000000001';
SELECT is(public.ucat_live_student_score_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), 1, 2, jsonb_build_object((SELECT question_id::text FROM live_placement_fixture), 1))->>'score_points', '1', 'DEV-598: completed direct questions retain partial credit');
SELECT ok(EXISTS (SELECT 1 FROM public.ucat_student_preparation_refresh_requests WHERE student_id = '10000000-0000-0000-0000-000000000001' AND requested_reasons @> ARRAY['activity_completed']), 'DEV-598: completed live direct questions queue normal Study plan activity');
SELECT is(public.ucat_live_student_score_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'), 1, 2, jsonb_build_object((SELECT question_id::text FROM live_placement_fixture), 1))->>'score_points', '1', 'DEV-598: retrying a completed direct-question score is idempotent');
SELECT throws_ok($$SELECT public.ucat_live_student_questions_marking('10000000-0000-0000-0000-000000000003', 'a5980000-0000-4000-8000-000000000008', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'))$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: another student cannot read completed question marking data');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_questions_marking(uuid,uuid,uuid)', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.ucat_live_student_score_questions(uuid,uuid,uuid,numeric,numeric,jsonb)', 'EXECUTE'), 'DEV-598: marking keys and scoring remain server-only');
SELECT is((SELECT count(*) FROM public.student_practice_sessions WHERE live_session_id = 'a5980000-0000-4000-8000-000000000008'), 1::bigint, 'DEV-598: completed direct work appears as one practice history occurrence');
SELECT is((SELECT stems_snapshot->0->'questions'->0->>'id' FROM public.student_practice_sessions WHERE live_session_id = 'a5980000-0000-4000-8000-000000000008'), (SELECT question_id::text FROM live_placement_fixture), 'DEV-598: practice history retains the frozen question for review');
SELECT is((SELECT count(*) FROM public.student_question_attempts WHERE live_session_id = 'a5980000-0000-4000-8000-000000000008'), 1::bigint, 'DEV-598: the answered question is published once to individual progress');
SELECT is((SELECT score FROM public.student_question_attempts WHERE live_session_id = 'a5980000-0000-4000-8000-000000000008'), 1::numeric, 'DEV-598: individual progress keeps the question score');
SELECT set_config('test.live_practice_id', (SELECT id::text FROM public.student_practice_sessions WHERE live_session_id = 'a5980000-0000-4000-8000-000000000008'), true);
SELECT set_config('test.live_set_id', (SELECT attempt->>'id' FROM live_set_attempt), true);
SELECT set_config('test.partial_live_set_id', (SELECT id::text FROM public.ucat_live_student_set_attempts WHERE session_id = 'a5980000-0000-4000-8000-000000000007'), true);
SELECT is((SELECT progress.best_score FROM public.student_ucat_question_progress progress JOIN public.student_question_attempts answer ON answer.student_id = progress.student_id AND answer.question_id = progress.question_id WHERE answer.student_practice_session_id = current_setting('test.live_practice_id')::uuid), 1::numeric, 'DEV-598: completing a direct-question occurrence publishes its best score to the existing Progress projection');
SELECT set_config('test.live_section_number', (SELECT section.section_number::text FROM public.student_practice_sessions practice JOIN public.ucat_sections section ON section.id = practice.ucat_section_id WHERE practice.live_session_id = 'a5980000-0000-4000-8000-000000000008'), true);
INSERT INTO public.students_online_access_manual (student_id, subject_id)
SELECT '10000000-0000-0000-0000-000000000001', id FROM public.subjects WHERE name = 'UCAT';
CREATE TEMP TABLE live_progress_original_scope AS SELECT stem.id, stem.access_scope FROM public.question_stems stem JOIN public.ucat_questions question ON question.question_stem_id = stem.id JOIN public.student_question_attempts answer ON answer.question_id = question.id JOIN public.student_practice_sessions practice ON practice.id = answer.student_practice_session_id WHERE practice.id = current_setting('test.live_practice_id')::uuid LIMIT 1;
UPDATE public.question_stems SET access_scope = 'private' WHERE id IN (SELECT id FROM live_progress_original_scope);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((public.get_student_ucat_section_progress_summary(current_setting('test.live_section_number')::integer)#>>'{section,correctScore}')::numeric, 1::numeric, 'DEV-598: entitled section Progress includes live-question partial credit');
SELECT is((public.get_student_ucat_section_progress_summary(current_setting('test.live_section_number')::integer)#>>'{section,maxScore}')::integer, 2, 'DEV-598: entitled section Progress includes the placement maximum once');
SELECT is((SELECT sum((item->>'correctScore')::numeric) FROM jsonb_array_elements(public.get_student_ucat_section_progress_summary(current_setting('test.live_section_number')::integer)->'categoryProgress') item), 1::numeric, 'DEV-598: entitled category totals include the live score');
SELECT is((SELECT sum(attempt_count) FROM public.vstudent_ucat_progress_series_daily_live WHERE source = 'set'), 1::bigint, 'DEV-598: entitled Progress graphs do not duplicate completed live sets');
RESET ROLE;
UPDATE public.question_stems SET access_scope = 'public' WHERE id IN (SELECT id FROM live_progress_original_scope);
SET LOCAL ROLE authenticated;
SELECT is((public.get_student_ucat_section_progress_summary(current_setting('test.live_section_number')::integer)#>>'{section,maxScore}')::integer, 2, 'DEV-598: accessible live questions are not counted twice in entitled section Progress');
SELECT is((SELECT (item->>'maxScore')::integer FROM jsonb_array_elements(public.get_student_ucat_progress_summary()->'sectionProgress') item WHERE (item->>'sectionNumber')::integer = current_setting('test.live_section_number')::integer), 2, 'DEV-598: accessible live questions are not counted twice in overall Progress');
RESET ROLE;
UPDATE public.question_stems stem SET access_scope = original.access_scope FROM live_progress_original_scope original WHERE stem.id = original.id;
DELETE FROM public.students_online_access_manual WHERE student_id = '10000000-0000-0000-0000-000000000001' AND subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT');
UPDATE public.student_online_product_relationships SET closed_at = now()
WHERE student_id = '10000000-0000-0000-0000-000000000001' AND product = 'UCAT_WEB' AND closed_at IS NULL;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_completed_attempts WHERE live_session_id = 'a5980000-0000-4000-8000-000000000008'), 1::bigint, 'DEV-598: the student can identify their completed direct-question session history');
SELECT ok(NOT public.is_ucat_student() AND NOT public.is_ucat_online_student(), 'DEV-598: direct-question history fixture has only session access');
SELECT is(public.get_student_ucat_section_progress_summary(1)#>>'{section,sectionNumber}', '1', 'DEV-598: a genuinely session-only student can open section progress');
SELECT is((public.get_student_ucat_section_progress_summary(current_setting('test.live_section_number')::integer)#>>'{section,correctScore}')::numeric, 1::numeric, 'DEV-598: session-only section progress preserves direct-question partial credit');
SELECT is((public.get_student_ucat_section_progress_summary(current_setting('test.live_section_number')::integer)#>>'{section,maxScore}')::integer, 2, 'DEV-598: session-only section progress retains the placement question maximum');
SELECT is((SELECT (item->>'correctScore')::numeric FROM jsonb_array_elements(public.get_student_ucat_progress_summary()->'sectionProgress') item WHERE (item->>'sectionNumber')::integer = current_setting('test.live_section_number')::integer), 1::numeric, 'DEV-598: overall Progress includes session-only direct-question partial credit');
SELECT is((SELECT (item->>'maxScore')::integer FROM jsonb_array_elements(public.get_student_ucat_progress_summary()->'sectionProgress') item WHERE (item->>'sectionNumber')::integer = current_setting('test.live_section_number')::integer), 2, 'DEV-598: overall Progress includes the direct placement question maximum');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_progress_attempt_history_live history JOIN public.vstudent_ucat_live_completed_attempts live ON live.id = history.id WHERE live.live_session_id = 'a5980000-0000-4000-8000-000000000008'), 1::bigint, 'DEV-598: session-only students see completed direct work in Progress history');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_practice_reviews review JOIN public.vstudent_ucat_live_completed_attempts live ON live.id = review.id WHERE live.live_session_id = 'a5980000-0000-4000-8000-000000000008'), 0::bigint, 'DEV-598: session-only students cannot read frozen practice review before End');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_practice_question_reviews answer JOIN public.vstudent_ucat_live_completed_attempts live ON live.id = answer.student_practice_session_id WHERE live.live_session_id = 'a5980000-0000-4000-8000-000000000008'), 0::bigint, 'DEV-598: session-only students cannot read direct-question review before End');
SELECT is((SELECT scaled_score FROM public.vstudent_ucat_live_set_reviews WHERE id = current_setting('test.live_set_id')::uuid), 310::numeric, 'DEV-598: session-only students can read their completed live-set review');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_set_question_reviews WHERE student_question_set_attempt_id = current_setting('test.live_set_id')::uuid), 44::bigint, 'DEV-598: completed live-set review retains the frozen question attempts');
SELECT is((SELECT sum(attempt_count) FROM public.vstudent_ucat_progress_series_daily_live WHERE source = 'set'), 1::bigint, 'DEV-598: session-only Progress graphs include the completed live set once');
SELECT is((SELECT sum(attempt_count) FROM public.vstudent_ucat_progress_series_daily_live WHERE source = 'practice'), 1::bigint, 'DEV-598: session-only Progress graphs include the completed live practice once');
SELECT is((SELECT sum(scaled_score_sum) FROM public.vstudent_ucat_progress_series_daily_live WHERE source = 'set'), 310::numeric, 'DEV-598: session-only set graph retains the completed scaled score');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_set_reviews WHERE id = current_setting('test.partial_live_set_id')::uuid), 0::bigint, 'DEV-598: unfinished live sets do not enter completed set review');
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_practice_reviews WHERE id = current_setting('test.live_practice_id')::uuid), 0::bigint, 'DEV-598: another student cannot read the completed direct-question review');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_practice_question_reviews WHERE student_practice_session_id = current_setting('test.live_practice_id')::uuid), 0::bigint, 'DEV-598: another student cannot read the completed direct-question answer');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_set_reviews WHERE id = current_setting('test.live_set_id')::uuid), 0::bigint, 'DEV-598: another student cannot read the completed live-set review');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_set_question_reviews WHERE student_question_set_attempt_id = current_setting('test.live_set_id')::uuid), 0::bigint, 'DEV-598: another student cannot read the completed live-set answers');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_completed_attempts WHERE live_session_id = 'a5980000-0000-4000-8000-000000000008'), 0::bigint, 'DEV-598: another student cannot identify the direct-question history');
RESET ROLE;
SELECT is((SELECT count(*) FROM public.student_question_set_attempts WHERE live_session_id = 'a5980000-0000-4000-8000-000000000008'), 0::bigint, 'DEV-598: a direct question does not create a set attempt');
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000008',
  (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = 'a5980000-0000-4000-8000-000000000008' AND position = 1),
  (SELECT revision FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'));
SELECT isnt(public.ucat_live_student_start_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008',
  (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'))->>'id', (SELECT attempt->>'id' FROM direct_question_attempt),
  'DEV-598: the same question in a separate stem occurrence starts a distinct attempt');
SELECT throws_ok($$SELECT public.ucat_live_student_questions_review('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = 'a5980000-0000-4000-8000-000000000008' AND position = 0))$$, 'PT409', 'This session has not ended', 'DEV-598: student direct-question review waits until End');
SELECT public.ucat_live_end('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000008', (SELECT revision FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000008'));
SELECT is(jsonb_array_length(public.ucat_live_student_review('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008')), 2, 'DEV-598: ended student review includes completed and partial direct-question occurrences');
SELECT is(jsonb_array_length(public.ucat_live_student_questions_review('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = 'a5980000-0000-4000-8000-000000000008' AND position = 0))->'questions'), 1, 'DEV-598: student review includes the completed frozen direct question');
SELECT is(jsonb_array_length(public.ucat_live_student_questions_review('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000008', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = 'a5980000-0000-4000-8000-000000000008' AND position = 1))->'questions'), 0, 'DEV-598: partial stem review hides unanswered questions');
SELECT is(jsonb_array_length(public.ucat_live_tutor_questions_review('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000008', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = 'a5980000-0000-4000-8000-000000000008' AND position = 0), '10000000-0000-0000-0000-000000000001')->'questions'), 1, 'DEV-598: assigned tutor reviews the completed direct question');
SELECT throws_ok($$SELECT public.ucat_live_tutor_questions_review('00000000-0000-0000-0000-000000000011', 'a5980000-0000-4000-8000-000000000008', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = 'a5980000-0000-4000-8000-000000000008' AND position = 0), '10000000-0000-0000-0000-000000000001')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot review direct-question work');
INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status)
SELECT 'a5980000-0000-4000-8000-000000000009', class_id, subject_id, type, start_at + interval '32 days', end_at + interval '32 days', status
FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff (session_id, staff_id, type) VALUES ('a5980000-0000-4000-8000-000000000009', '00000000-0000-0000-0000-000000000010', 'MAIN_TUTOR');
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000009', '10000000-0000-0000-0000-000000000001');
CREATE TEMP TABLE live_module_fixture AS
SELECT module.id, module.title FROM public.ucat_learning_modules module
WHERE module.kind = 'lesson' AND module.status = 'published' AND module.deleted_at IS NULL
  AND EXISTS (SELECT 1 FROM public.ucat_learning_module_blocks item WHERE item.learning_module_id = module.id AND item.block_type = 'text' AND item.deleted_at IS NULL)
ORDER BY module.id LIMIT 1;
SELECT is((SELECT count(*) FROM live_module_fixture), 1::bigint, 'DEV-598: a seeded published lesson contains a text block');
INSERT INTO public.ucat_learning_module_blocks (id, learning_module_id, block_type, index, require_completion_before_next, content, question_stem_id)
VALUES ('a5980000-0000-4000-8000-000000000101', (SELECT id FROM live_module_fixture), 'question_stem', 10001, false, '{}'::jsonb, (SELECT id FROM live_placement_stem)),
       ('a5980000-0000-4000-8000-000000000102', (SELECT id FROM live_module_fixture), 'text', 10002, false, '{"body":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Worked solution: the conclusion follows from the evidence."}]}]}}'::jsonb, NULL);
UPDATE public.ucat_skill_trainer_items SET is_active = true WHERE id = 'b1000001-0000-4000-8000-000000000011';
INSERT INTO public.ucat_learning_module_blocks (id, learning_module_id, block_type, index, require_completion_before_next, content, skill_trainer_id)
VALUES ('a5980000-0000-4000-8000-000000000103', (SELECT id FROM live_module_fixture), 'skill_trainer', 10003, false, '{}'::jsonb, 'a1000001-0000-4000-8000-000000000001');
SELECT public.ucat_live_replace_attachments('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000009',
  jsonb_build_array(jsonb_build_object('resource_kind', 'learning-module', 'resource_id', (SELECT id FROM live_module_fixture)),
    jsonb_build_object('resource_kind', 'learning-module', 'resource_id', (SELECT id FROM live_module_fixture))));
SELECT public.ucat_live_join('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000009');
SELECT public.ucat_live_start('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000009');
SELECT public.ucat_live_student_join('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009');
SELECT is(public.ucat_live_student_module_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'))->>'title', (SELECT title FROM live_module_fixture), 'DEV-598: the assigned student reads the active session lesson without catalog entitlement');
SELECT is((SELECT item->'content' FROM jsonb_array_elements(public.ucat_live_student_module_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'))->'blocks') item WHERE item->>'block_type' = 'text' ORDER BY (item->>'index')::integer LIMIT 1),
  (SELECT content FROM public.ucat_learning_module_blocks WHERE learning_module_id = (SELECT id FROM live_module_fixture) AND block_type = 'text' AND deleted_at IS NULL ORDER BY index, id LIMIT 1), 'DEV-598: the active lesson returns its authored text');
SELECT is((SELECT item->'content' FROM jsonb_array_elements(public.ucat_live_student_module_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'))->'blocks') item WHERE item->>'id' = 'a5980000-0000-4000-8000-000000000102'), 'null'::jsonb, 'DEV-598: post-question lesson text is not exposed before live question review');
SELECT throws_ok($$SELECT public.ucat_live_student_module_content('10000000-0000-0000-0000-000000000003', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'))$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: an off-roster student cannot read the active lesson');
SELECT throws_ok($$SELECT public.ucat_live_student_module_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = 'a5980000-0000-4000-8000-000000000009' AND position = 1))$$, 'PT409', 'Live learning module unavailable', 'DEV-598: an upcoming occurrence cannot be opened before the tutor moves');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_module_content(uuid,uuid,uuid)', 'EXECUTE'), 'DEV-598: the lesson reader is service-only');
SELECT ok((SELECT cardinality(item_ids) >= 2 FROM public.ucat_live_module_trainer_queues WHERE block_id = (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009') AND module_block_id = 'a5980000-0000-4000-8000-000000000103'), 'DEV-598: the embedded trainer queue is fixed when the session starts');
SELECT is(jsonb_array_length(public.ucat_live_student_module_trainer_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000103')->'items'), (SELECT cardinality(item_ids) FROM public.ucat_live_module_trainer_queues WHERE block_id = (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009') AND module_block_id = 'a5980000-0000-4000-8000-000000000103'), 'DEV-598: the student sees the shared embedded trainer queue');
SELECT is(public.ucat_live_module_trainer_preview('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000103'), public.ucat_live_student_module_trainer_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000103')->'items', 'DEV-598: tutor and student see the same embedded trainer queue in the same order');
SELECT throws_ok($$SELECT public.ucat_live_module_trainer_preview('00000000-0000-0000-0000-000000000011', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000103')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot read the embedded trainer queue');
SELECT is(public.ucat_live_student_module_trainer_start('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000103', (SELECT initial FROM trainer_state_fixture))->'attempt'->>'score', '0', 'DEV-598: an embedded trainer starts in the active lesson occurrence');
SELECT is(public.ucat_live_student_module_trainer_save('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000103', 0, jsonb_set((SELECT initial FROM trainer_state_fixture), '{attempt,score}', '10'::jsonb))->'attempt'->>'score', '10', 'DEV-598: an embedded trainer saves its score');
SELECT is(public.ucat_live_student_module_trainer_start('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000103', (SELECT initial FROM trainer_state_fixture))->'attempt'->>'score', '10', 'DEV-598: the embedded trainer restores its saved score');
SELECT throws_ok($$SELECT public.ucat_live_student_module_trainer_save('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000103', 0, (SELECT initial FROM trainer_state_fixture))$$, 'PT409', 'Trainer attempt changed', 'DEV-598: stale embedded trainer writes are rejected');
SELECT throws_ok($$SELECT public.ucat_live_student_module_trainer_content('10000000-0000-0000-0000-000000000003', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000103')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: an off-roster student cannot read an embedded trainer');
SELECT is(public.ucat_live_student_module_question_state('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101'), NULL::jsonb, 'DEV-598: checking lesson question state does not start an attempt');
CREATE TEMP TABLE module_question_attempt AS SELECT public.ucat_live_student_module_start_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101') AS attempt;
SELECT throws_ok($$SELECT public.ucat_live_student_module_questions_feedback('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101')$$, 'PT409', 'This lesson question is not complete', 'DEV-598: lesson feedback cannot expose answers before submission');
SELECT is(jsonb_array_length(public.ucat_live_student_module_questions_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101')->0->'questions'), 1, 'DEV-598: the assigned student can start the embedded question stem');
SELECT ok(NOT jsonb_path_exists(public.ucat_live_student_module_questions_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101'), '$.**.answer_key_value') AND NOT jsonb_path_exists(public.ucat_live_student_module_questions_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101'), '$.**.answerKeyValue'), 'DEV-598: embedded student questions do not expose marking keys');
SELECT is(public.ucat_live_student_module_save_question_response('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101', (SELECT question_id FROM live_placement_fixture), jsonb_build_object('kind','placement','placements',jsonb_build_object((SELECT option_id::text FROM live_placement_fixture),'yes')))->'responses'->((SELECT question_id FROM live_placement_fixture)::text)->'placements'->>((SELECT option_id FROM live_placement_fixture)::text), 'yes', 'DEV-598: the student can save a placement inside the active lesson');
SELECT is(public.ucat_live_student_module_start_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101')->'responses'->((SELECT question_id FROM live_placement_fixture)::text)->'placements'->>((SELECT option_id FROM live_placement_fixture)::text), 'yes', 'DEV-598: restarting an embedded question restores its response');
SELECT is(public.ucat_live_student_module_question_state('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101')->'responses'->((SELECT question_id FROM live_placement_fixture)::text)->'placements'->>((SELECT option_id FROM live_placement_fixture)::text), 'yes', 'DEV-598: lesson question state restores the saved response without restarting');
SELECT throws_ok($$SELECT public.ucat_live_student_save_question_response('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), (SELECT question_id FROM live_placement_fixture), '{"kind":"placement","placements":{}}'::jsonb)$$, 'PT409', 'These questions have not been started', 'DEV-598: a standalone question route cannot alter an embedded attempt');
SELECT throws_ok($$SELECT public.ucat_live_student_module_questions_content('10000000-0000-0000-0000-000000000003', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: an off-roster student cannot read embedded questions');
SELECT public.ucat_live_student_module_finish_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101');
SELECT is((SELECT item->'content' FROM jsonb_array_elements(public.ucat_live_student_module_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'))->'blocks') item WHERE item->>'id' = 'a5980000-0000-4000-8000-000000000102'), 'null'::jsonb, 'DEV-598: live completion does not release the worked solution');
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000009', '10000000-0000-0000-0000-000000000002');
SELECT public.ucat_live_student_join('10000000-0000-0000-0000-000000000002', 'a5980000-0000-4000-8000-000000000009');
SELECT is((SELECT item->'content' FROM jsonb_array_elements(public.ucat_live_student_module_content('10000000-0000-0000-0000-000000000002', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'))->'blocks') item WHERE item->>'id' = 'a5980000-0000-4000-8000-000000000102'), 'null'::jsonb, 'DEV-598: another student cannot unlock the worked solution');
SELECT is(public.ucat_live_student_module_score_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101', 0, 2, jsonb_build_object((SELECT question_id::text FROM live_placement_fixture),0))->>'total_points', '2', 'DEV-598: completed embedded questions retain their scoring maximum');
SELECT is(public.ucat_live_student_module_questions_feedback('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101'), jsonb_build_object('score_points', 0, 'total_points', 2), 'DEV-598: live lesson feedback returns only the raw score');
INSERT INTO public.student_online_product_relationships (student_id, product, started_at)
SELECT id, 'UCAT_WEB', now() FROM public.students WHERE user_id = '10000000-0000-0000-0000-000000000001'
ON CONFLICT DO NOTHING;
UPDATE public.student_online_product_relationships SET closed_at = NULL
WHERE student_id = '10000000-0000-0000-0000-000000000001' AND product = 'UCAT_WEB';
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SELECT ok(public.is_ucat_online_student(), 'DEV-598: the Progress privacy fixture has online access');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_my_practice_sessions WHERE id = ((SELECT attempt->>'id' FROM module_question_attempt)::uuid)), 0::bigint, 'DEV-598: ordinary practice view cannot expose embedded answers before the live session ends');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_practice_reviews WHERE id = ((SELECT attempt->>'id' FROM module_question_attempt)::uuid)), 0::bigint, 'DEV-598: Progress cannot expose embedded answers before the live session ends');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_practice_question_reviews WHERE student_practice_session_id = ((SELECT attempt->>'id' FROM module_question_attempt)::uuid)), 0::bigint, 'DEV-598: Progress cannot expose embedded question review before the live session ends');
SELECT ok(NOT has_function_privilege('authenticated', 'public.ucat_live_student_module_questions_feedback(uuid,uuid,uuid,uuid)', 'EXECUTE'), 'DEV-598: lesson feedback is service-only');
SELECT throws_ok($$SELECT public.ucat_live_student_module_questions_feedback('10000000-0000-0000-0000-000000000002', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101')$$, 'PT409', 'This lesson question is not complete', 'DEV-598: another student cannot read completed lesson feedback');
SELECT public.ucat_live_student_leave('10000000-0000-0000-0000-000000000002', 'a5980000-0000-4000-8000-000000000009');
SELECT is((SELECT mode::text FROM public.student_question_attempts WHERE live_question_attempt_id = ((SELECT attempt->>'id' FROM module_question_attempt)::uuid)), 'question_stem', 'DEV-598: completed embedded stem work enters individual question history as a stem');
SELECT public.ucat_live_student_leave('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009');
SELECT throws_ok($$SELECT public.ucat_live_student_module_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'))$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: leaving removes access to the active lesson');
SELECT public.ucat_live_student_join('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009');
SELECT public.ucat_live_move('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000009', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = 'a5980000-0000-4000-8000-000000000009' AND position = 1), (SELECT revision FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'));
SELECT is(public.ucat_live_student_module_trainer_start('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000103', (SELECT initial FROM trainer_state_fixture))->'attempt'->>'score', '0', 'DEV-598: a repeated lesson occurrence has a separate embedded trainer attempt');
SELECT isnt(public.ucat_live_student_module_start_questions('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101')->>'id', (SELECT attempt->>'id' FROM module_question_attempt), 'DEV-598: a repeated lesson occurrence has a separate embedded question attempt');
SELECT is((SELECT item->'content' FROM jsonb_array_elements(public.ucat_live_student_module_content('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'))->'blocks') item WHERE item->>'id' = 'a5980000-0000-4000-8000-000000000102'), 'null'::jsonb, 'DEV-598: a prior lesson occurrence does not unlock the repeated occurrence solution');
SELECT throws_ok($$SELECT public.ucat_live_student_module_questions_feedback('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT id FROM public.ucat_live_session_blocks WHERE session_id = 'a5980000-0000-4000-8000-000000000009' AND position = 0), 'a5980000-0000-4000-8000-000000000101')$$, 'PT409', 'This lesson question is not complete', 'DEV-598: live feedback cannot read an inactive lesson occurrence');
SELECT throws_ok($$SELECT public.ucat_live_student_module_review('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009')$$, 'PT409', 'This session has not ended', 'DEV-598: embedded Session review is unavailable before End');
SELECT public.ucat_live_end('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000009', (SELECT revision FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'));
SELECT is((SELECT count(*) FROM public.vstudent_ucat_my_practice_sessions WHERE id = ((SELECT attempt->>'id' FROM module_question_attempt)::uuid)), 1::bigint, 'DEV-598: ordinary practice view restores embedded answers after the session ends');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_practice_reviews WHERE id = ((SELECT attempt->>'id' FROM module_question_attempt)::uuid)), 1::bigint, 'DEV-598: Progress can review embedded answers after the session ends');
SELECT is((SELECT count(*) FROM public.vstudent_ucat_live_practice_question_reviews WHERE student_practice_session_id = ((SELECT attempt->>'id' FROM module_question_attempt)::uuid)), 1::bigint, 'DEV-598: Progress can review the embedded question after the session ends');
SELECT is(jsonb_array_length(public.ucat_live_student_module_review('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009')), 4, 'DEV-598: student Session review lists each embedded question and trainer occurrence');
SELECT is(jsonb_array_length(public.ucat_live_student_module_questions_review('10000000-0000-0000-0000-000000000001', 'a5980000-0000-4000-8000-000000000009', (SELECT block_id FROM public.ucat_live_student_question_attempts WHERE id = ((SELECT attempt->>'id' FROM module_question_attempt)::uuid)), 'a5980000-0000-4000-8000-000000000101')->'questions'), 1, 'DEV-598: the completed embedded question review shows the frozen question');
SELECT is(jsonb_array_length(public.ucat_live_tutor_module_questions_review('00000000-0000-0000-0000-000000000010', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101', '10000000-0000-0000-0000-000000000001')->'questions'), 0, 'DEV-598: partial embedded review hides unanswered questions');
SELECT throws_ok($$SELECT public.ucat_live_tutor_module_questions_review('00000000-0000-0000-0000-000000000011', 'a5980000-0000-4000-8000-000000000009', (SELECT active_block_id FROM public.ucat_live_sessions WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 'a5980000-0000-4000-8000-000000000101', '10000000-0000-0000-0000-000000000001')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: an unassigned tutor cannot review embedded work');
SELECT throws_ok($$SELECT public.ucat_live_student_module_review('10000000-0000-0000-0000-000000000003', 'a5980000-0000-4000-8000-000000000009')$$, '42501', 'Not assigned to this UCAT session', 'DEV-598: another student cannot review embedded work');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_module_student_work WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 4::bigint, 'DEV-598: an assigned tutor sees each nested Session review item');
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000011","role":"authenticated"}', true);
SELECT is((SELECT count(*) FROM public.vtutor_ucat_live_module_student_work WHERE session_id = 'a5980000-0000-4000-8000-000000000009'), 0::bigint, 'DEV-598: an unassigned tutor cannot list nested Session review items');
RESET ROLE;
SELECT * FROM finish();
ROLLBACK;
