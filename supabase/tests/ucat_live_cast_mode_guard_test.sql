BEGIN;
SELECT no_plan();
CREATE TEMP TABLE cast_mode_question AS
SELECT question.id FROM public.ucat_questions question JOIN public.question_stems stem ON stem.id = question.question_stem_id
WHERE question.deleted_at IS NULL AND stem.deleted_at IS NULL ORDER BY question.id LIMIT 1;
SELECT is((SELECT count(*) FROM cast_mode_question), 1::bigint, 'DEV-598: a seeded question supports the cast mode fixture');
INSERT INTO public.sessions (id, class_id, subject_id, type, start_at, end_at, status)
SELECT 'a5980000-0000-4000-8000-000000000022', class_id, (SELECT id FROM public.subjects WHERE name = 'UCAT'), type, start_at + interval '200 days', end_at + interval '200 days', 'ACTIVE'
FROM public.sessions WHERE id = '50000000-0000-0000-0000-000000000005';
INSERT INTO public.sessions_staff (session_id, staff_id, type) VALUES ('a5980000-0000-4000-8000-000000000022', '00000000-0000-0000-0000-000000000010', 'MAIN_TUTOR');
INSERT INTO public.sessions_students (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000022', '10000000-0000-0000-0000-000000000001');
INSERT INTO public.ucat_live_sessions (session_id) VALUES ('a5980000-0000-4000-8000-000000000022');
INSERT INTO public.ucat_live_session_blocks (id, session_id, position, resource_kind, resource_id) SELECT 'a5980000-0000-4000-8000-000000000023', 'a5980000-0000-4000-8000-000000000022', 0, 'question', id FROM cast_mode_question;
UPDATE public.ucat_live_sessions SET active_block_id = 'a5980000-0000-4000-8000-000000000023' WHERE session_id = 'a5980000-0000-4000-8000-000000000022';
INSERT INTO public.ucat_live_session_presence (session_id, staff_id) VALUES ('a5980000-0000-4000-8000-000000000022', '00000000-0000-0000-0000-000000000010');
INSERT INTO public.ucat_live_student_presence (session_id, student_id) VALUES ('a5980000-0000-4000-8000-000000000022', '10000000-0000-0000-0000-000000000001');
SELECT is(public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022','a5980000-0000-4000-8000-000000000023',(SELECT id FROM cast_mode_question)),1::bigint,'DEV-598: the assigned tutor can present in person');
SELECT ok(public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000022',1) ? 'prompt','DEV-598: the assigned student can read an in-person projection');
SELECT ok(public.ucat_live_cast_presenter_projection('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',1) ? 'prompt','DEV-598: the assigned presenter can read the in-person projection');
INSERT INTO public.ucat_live_session_delivery (session_id, online) VALUES ('a5980000-0000-4000-8000-000000000022', true);
SELECT throws_ok($$SELECT public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022','a5980000-0000-4000-8000-000000000023',(SELECT id FROM cast_mode_question))$$,'PT409','Cast unavailable for this session','DEV-598: online mode rejects legacy cast entry');
SELECT throws_ok($$SELECT public.ucat_live_cast_module_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022','a5980000-0000-4000-8000-000000000023','a5980000-0000-4000-8000-000000000024',(SELECT id FROM cast_mode_question))$$,'PT409','Cast unavailable for this session','DEV-598: online mode rejects module cast entry');
SELECT throws_ok($$SELECT public.ucat_live_cast_trainer_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022','a5980000-0000-4000-8000-000000000023',NULL,'a5980000-0000-4000-8000-000000000024')$$,'PT409','Cast unavailable for this session','DEV-598: online mode rejects trainer cast entry');
SELECT throws_ok($$SELECT public.ucat_live_cast_trainer_begin_before_new_image_links('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022','a5980000-0000-4000-8000-000000000023',NULL,'a5980000-0000-4000-8000-000000000024')$$,'PT409','Cast unavailable for this session','DEV-598: online mode rejects the existing privileged trainer helper');
SELECT throws_ok($$SELECT public.ucat_live_cast_lesson_text_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022','a5980000-0000-4000-8000-000000000023','a5980000-0000-4000-8000-000000000024')$$,'PT409','Cast unavailable for this session','DEV-598: online mode rejects lesson text cast entry');
SELECT throws_ok($$SELECT public.ucat_live_cast_lesson_file_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022','a5980000-0000-4000-8000-000000000023','a5980000-0000-4000-8000-000000000024')$$,'PT409','Cast unavailable for this session','DEV-598: online mode rejects lesson file cast entry');
SELECT throws_ok($$SELECT public.ucat_live_cast_lesson_video_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022','a5980000-0000-4000-8000-000000000023','a5980000-0000-4000-8000-000000000024')$$,'PT409','Cast unavailable for this session','DEV-598: online mode rejects lesson video cast entry');
SELECT throws_ok($$SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000022',1)$$,'PT409','Cast unavailable for this session','DEV-598: online mode rejects the existing student projection');
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_projection('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',1)$$,'PT409','Cast unavailable for this session','DEV-598: online mode rejects the existing presenter projection');
SELECT throws_ok($$SELECT public.ucat_live_cast_presented_source('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',1)$$,'PT409','Cast unavailable for this session','DEV-598: online mode rejects the rich presented source');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_live_cast_begin(uuid,uuid,uuid,uuid)','EXECUTE') AND to_regprocedure('public.ucat_live_cast_begin_before_mode_guard(uuid,uuid,uuid,uuid)') IS NULL,'DEV-598: browsers cannot call a privileged or unguarded cast entry');
SELECT ok(NOT has_function_privilege('authenticated','public.ucat_live_cast_projection(uuid,uuid,bigint)','EXECUTE') AND to_regprocedure('public.ucat_live_cast_projection_before_mode_guard(uuid,uuid,bigint)') IS NULL,'DEV-598: browsers cannot call a privileged or unguarded cast projection');
CREATE OR REPLACE FUNCTION public.ucat_live_call_mode(p_actor_user_id uuid,p_session_id uuid,p_role text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT NULL::boolean $$;
SELECT throws_ok($$SELECT public.ucat_live_cast_begin('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022','a5980000-0000-4000-8000-000000000023',(SELECT id FROM cast_mode_question))$$,'PT409','Cast unavailable for this session','DEV-598: an unknown mode rejects legacy cast entry');
SELECT throws_ok($$SELECT public.ucat_live_cast_projection('10000000-0000-0000-0000-000000000001','a5980000-0000-4000-8000-000000000022',1)$$,'PT409','Cast unavailable for this session','DEV-598: an unknown mode rejects student projection');
SELECT throws_ok($$SELECT public.ucat_live_cast_presenter_projection('00000000-0000-0000-0000-000000000010','a5980000-0000-4000-8000-000000000022',1)$$,'PT409','Cast unavailable for this session','DEV-598: an unknown mode rejects presenter projection');
SELECT * FROM finish();
ROLLBACK;
