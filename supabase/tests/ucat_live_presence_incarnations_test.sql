BEGIN;
SELECT no_plan();

UPDATE public.sessions SET subject_id = (SELECT id FROM public.subjects WHERE name = 'UCAT' LIMIT 1)
WHERE id = '50000000-0000-0000-0000-000000000005';

SELECT is(public.ucat_live_presence_command('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'version')->>'revision', '0', 'DEV-598: a tutor reads the initial presence revision');
SELECT is(public.ucat_live_presence_command('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'reserve', 0)->>'revision', '1', 'DEV-598: a tutor reserves the observed revision');
SELECT is(public.ucat_live_presence_command('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'enter', 1)->>'revision', '1', 'DEV-598: a tutor activates their reservation');
SELECT is(public.ucat_live_presence_command('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'reserve', 1)->>'revision', '2', 'DEV-598: a tutor rejoin reserves a newer incarnation');
SELECT public.ucat_live_presence_command('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'enter', 2);
SELECT public.ucat_live_presence_command('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'leave', 1);
SELECT ok(EXISTS (SELECT 1 FROM public.ucat_live_session_presence WHERE session_id = '50000000-0000-0000-0000-000000000005' AND staff_id = '00000000-0000-0000-0000-000000000010'), 'DEV-598: a stale tutor leave cannot remove rejoin presence');
SELECT throws_ok($$SELECT public.ucat_live_presence_command('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'refresh', 1)$$, 'PT409', 'Presence changed', 'DEV-598: a stale tutor heartbeat cannot refresh rejoin presence');
SELECT throws_ok($$SELECT public.ucat_live_presence_command('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'enter', 1)$$, 'PT409', 'Presence changed', 'DEV-598: a stale tutor entry cannot replace rejoin presence');
SELECT public.ucat_live_presence_command('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'leave', 2);
SELECT ok(NOT EXISTS (SELECT 1 FROM public.ucat_live_session_presence WHERE session_id = '50000000-0000-0000-0000-000000000005' AND staff_id = '00000000-0000-0000-0000-000000000010'), 'DEV-598: a current tutor leave clears their presence');
SELECT public.ucat_live_presence_command('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'reserve', 2);
SELECT public.ucat_live_presence_command('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'leave', 3);
SELECT throws_ok($$SELECT public.ucat_live_presence_command('00000000-0000-0000-0000-000000000010', '50000000-0000-0000-0000-000000000005', 'tutor', 'enter', 3)$$, 'PT409', 'Presence changed', 'DEV-598: an exited tutor reservation cannot activate late');

SELECT is(public.ucat_live_presence_command((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005', 'student', 'version')->>'revision', '0', 'DEV-598: a student reads the initial presence revision');
SELECT is(public.ucat_live_presence_command((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005', 'student', 'reserve', 0)->>'revision', '1', 'DEV-598: a student reserves the observed revision');
SELECT is(public.ucat_live_presence_command((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005', 'student', 'enter', 1)->>'revision', '1', 'DEV-598: a student activates their reservation');
SELECT is(public.ucat_live_presence_command((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005', 'student', 'reserve', 1)->>'revision', '2', 'DEV-598: a student rejoin reserves a newer incarnation');
SELECT public.ucat_live_presence_command((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005', 'student', 'enter', 2);
SELECT public.ucat_live_presence_command((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005', 'student', 'leave', 1);
SELECT ok(EXISTS (SELECT 1 FROM public.ucat_live_student_presence WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'), 'DEV-598: a stale student leave cannot remove rejoin presence');
SELECT throws_ok($$SELECT public.ucat_live_presence_command((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005', 'student', 'refresh', 1)$$, 'PT409', 'Presence changed', 'DEV-598: a stale student heartbeat cannot refresh rejoin presence');
SELECT throws_ok($$SELECT public.ucat_live_presence_command((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005', 'student', 'enter', 1)$$, 'PT409', 'Presence changed', 'DEV-598: a stale student entry cannot replace rejoin presence');
SELECT public.ucat_live_presence_command((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005', 'student', 'leave', 2);
SELECT ok(NOT EXISTS (SELECT 1 FROM public.ucat_live_student_presence WHERE session_id = '50000000-0000-0000-0000-000000000005' AND student_id = '10000000-0000-0000-0000-000000000001'), 'DEV-598: a current student leave clears their presence');
SELECT public.ucat_live_presence_command((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005', 'student', 'reserve', 2);
SELECT public.ucat_live_presence_command((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005', 'student', 'leave', 3);
SELECT throws_ok($$SELECT public.ucat_live_presence_command((SELECT user_id FROM public.students WHERE id = '10000000-0000-0000-0000-000000000001'), '50000000-0000-0000-0000-000000000005', 'student', 'enter', 3)$$, 'PT409', 'Presence changed', 'DEV-598: an exited student reservation cannot activate late');

SELECT ok(NOT has_function_privilege('anon', 'public.ucat_live_presence_command(uuid,uuid,text,text,integer)', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.ucat_live_presence_command(uuid,uuid,text,text,integer)', 'EXECUTE'), 'DEV-598: browsers cannot invoke presence commands directly');
SELECT ok(NOT has_table_privilege('anon', 'public.ucat_live_presence_incarnations', 'SELECT') AND NOT has_table_privilege('authenticated', 'public.ucat_live_presence_incarnations', 'SELECT,INSERT,UPDATE,DELETE'), 'DEV-598: browser roles have no presence incarnation table privileges');
-- A response lost after commit can be replayed only by the same reservation.
DELETE FROM public.ucat_live_presence_incarnations
WHERE session_id = '50000000-0000-0000-0000-000000000005';
SELECT is(
  public.ucat_live_reserve_presence('00000000-0000-0000-0000-000000000010',
    '50000000-0000-0000-0000-000000000005', 'tutor', 0, 'a6860000-0000-4000-8000-000000000081')->>'revision',
  '1', 'A new browser request reserves the room once'
);
SELECT is(
  public.ucat_live_reserve_presence('00000000-0000-0000-0000-000000000010',
    '50000000-0000-0000-0000-000000000005', 'tutor', 0, 'a6860000-0000-4000-8000-000000000081')->>'revision',
  '1', 'Replaying the same request returns its committed reservation'
);
SELECT is(
  public.ucat_live_reserve_presence('00000000-0000-0000-0000-000000000010',
    '50000000-0000-0000-0000-000000000005', 'tutor', 1, 'a6860000-0000-4000-8000-000000000082')->>'revision',
  '2', 'An intentional new visit can reserve the next version'
);
SELECT throws_ok(
  $$SELECT public.ucat_live_reserve_presence('00000000-0000-0000-0000-000000000010',
    '50000000-0000-0000-0000-000000000005', 'tutor', 0, 'a6860000-0000-4000-8000-000000000081')$$,
  'PT409', 'Presence changed', 'An older reservation cannot displace the later tab'
);
SELECT ok(NOT has_function_privilege('authenticated',
  'public.ucat_live_reserve_presence(uuid,uuid,text,integer,uuid)', 'EXECUTE'), 'Replay is API-only');

SELECT * FROM finish();
ROLLBACK;
