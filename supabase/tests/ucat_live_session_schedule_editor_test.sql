BEGIN;
SELECT no_plan();
INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status)
SELECT 'a5980000-0000-4000-8000-000000000055', class_id, (SELECT id FROM public.subjects WHERE name = 'UCAT'), type, '2026-12-18 03:30+00', '2026-12-18 04:30+00', 'ACTIVE'
FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff (session_id, staff_id, type) VALUES ('a5980000-0000-4000-8000-000000000055', '00000000-0000-0000-0000-000000000010', 'MAIN_TUTOR');
SELECT is((public.ucat_live_session_schedule('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000055')->>'editable')::boolean, false, 'DEV-598: an in-person session has a read-only schedule');
SELECT throws_ok($$SELECT public.ucat_live_update_session_schedule('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000055','Workshop','2026-12-19 03:30+00',90,(SELECT COALESCE(long_name, short_name) FROM public.sessions WHERE id = 'a5980000-0000-4000-8000-000000000055'),'2026-12-18 03:30+00','2026-12-18 04:30+00')$$,'PT409','Session schedule is no longer editable','DEV-598: in-person schedule writes are rejected');
INSERT INTO public.ucat_live_session_delivery (session_id, online, name) VALUES ('a5980000-0000-4000-8000-000000000055', true, 'Practice');
SELECT is((public.ucat_live_session_schedule('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000055')->>'editable')::boolean, true, 'DEV-598: an assigned tutor can edit online before Start');
SELECT throws_ok($$SELECT public.ucat_live_session_schedule('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000055')$$,'42501','Not assigned to this UCAT session','DEV-598: unassigned actors cannot read editor schedule');
SELECT throws_ok($$SELECT public.ucat_live_update_session_schedule('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000055','Workshop','2026-12-19 03:30+00',90,'Practice','2026-12-18 03:30+00','2026-12-18 04:30+00')$$,'42501','Not assigned to this UCAT session','DEV-598: unassigned actors cannot change schedule');
SELECT lives_ok($$SELECT public.ucat_live_update_session_schedule('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000055','Workshop','2026-12-19 03:30+00',90,'Practice','2026-12-18 03:30+00','2026-12-18 04:30+00')$$,'DEV-598: an assigned tutor can update an online schedule');
SELECT is((SELECT long_name FROM public.sessions WHERE id = 'a5980000-0000-4000-8000-000000000055'),'Workshop','DEV-598: the saved name remains visible');
SELECT is((SELECT end_at FROM public.sessions WHERE id = 'a5980000-0000-4000-8000-000000000055'),'2026-12-19 05:00+00'::timestamptz,'DEV-598: the saved end follows the selected duration');
SELECT throws_ok($$SELECT public.ucat_live_update_session_schedule('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000055','Other','2026-12-19 03:30+00',90,'Practice','2026-12-18 03:30+00','2026-12-18 04:30+00')$$,'PT409','Session schedule is no longer editable','DEV-598: stale schedule changes do not overwrite a co-tutor');
INSERT INTO public.ucat_live_sessions (session_id) VALUES ('a5980000-0000-4000-8000-000000000055');
SELECT is((public.ucat_live_session_schedule('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000055')->>'editable')::boolean, false, 'DEV-598: started sessions show a read-only schedule');
SELECT throws_ok($$SELECT public.ucat_live_update_session_schedule('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000055','Other','2026-12-19 03:30+00',90,'Workshop','2026-12-19 03:30+00','2026-12-19 05:00+00')$$,'PT409','Session schedule is no longer editable','DEV-598: started session schedule writes are rejected');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_live_update_session_schedule(uuid,uuid,text,timestamptz,integer,text,timestamptz,timestamptz)','EXECUTE'),'DEV-598: schedule writes are API-only');
SELECT * FROM finish();
ROLLBACK;
