BEGIN;
SELECT plan(38);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
CREATE TEMP TABLE meeting_fixture AS
SELECT public.save_manual_meeting(
  'CHECK_IN', '2030-01-01 00:00Z', '2030-01-01 01:00Z', 'online',
  '{}', ARRAY['60000000-0000-0000-0000-000000000001']::uuid[], '{}', '{}'
) AS session_id;

RESET ROLE;
ALTER TABLE meeting_fixture ADD COLUMN original_token text;
ALTER TABLE meeting_fixture ADD COLUMN restored_token text;
UPDATE meeting_fixture f SET original_token = (
  SELECT i.token FROM public.manual_meeting_invitations i WHERE i.session_id = f.session_id AND i.revoked_at IS NULL
);

SELECT is((SELECT public.manual_meeting_guest(original_token)->>'status' FROM meeting_fixture), 'booked', 'opening a guest link leaves the meeting booked');
SELECT is((SELECT public.manual_meeting_guest(original_token, 'confirm')->>'status' FROM meeting_fixture), 'confirmed', 'a guest link confirms without an account');
SELECT is((SELECT public.manual_meeting_guest(original_token, 'confirm')->>'status' FROM meeting_fixture), 'confirmed', 'confirming again is idempotent');
SELECT ok((SELECT NOT (public.manual_meeting_guest(original_token) ?| ARRAY['session_id', 'recipients', 'room_url']) FROM meeting_fixture), 'guest booking view has no identifiers, roster or room URL');
SELECT is((SELECT public.manual_meeting_guest(original_token, 'wait', '10000000-0000-4000-8000-000000000001')->>'admission' FROM meeting_fixture), 'waiting', 'a link opens a waiting visit independently of confirmation');
SELECT is((SELECT public.manual_meeting_guest(original_token, 'wait', '10000000-0000-4000-8000-000000000002')->>'admission' FROM meeting_fixture), 'waiting', 'a second visit on the same link waits independently');
SELECT is((SELECT public.manual_meeting_guest(original_token, 'join', '10000000-0000-4000-8000-000000000002')->>'admission' FROM meeting_fixture), 'waiting', 'waiting does not issue meeting credentials');

ALTER TABLE meeting_fixture ADD COLUMN room_id uuid;
UPDATE meeting_fixture SET room_id = (public.manual_meeting_host(session_id, '00000000-0000-0000-0000-000000000001', 'start')->'room'->>'id')::uuid;
SELECT public.manual_meeting_host(session_id, '00000000-0000-0000-0000-000000000001', 'publish', room_id, 'https://fictional.daily.co/owned-meeting') FROM meeting_fixture;
SELECT is((SELECT public.manual_meeting_host(session_id, '00000000-0000-0000-0000-000000000001', 'heartbeat', room_id)->>'present' FROM meeting_fixture), 'true', 'host presence follows a heartbeat');
SELECT is((SELECT public.manual_meeting_guest(original_token, 'join', '10000000-0000-4000-8000-000000000001')->>'admission' FROM meeting_fixture), 'waiting', 'host presence does not admit either visit');
SELECT is((SELECT public.manual_meeting_host(session_id, '00000000-0000-0000-0000-000000000010', 'admit', room_id,
  p_visit_id => (SELECT id FROM public.manual_meeting_visits WHERE proof = '10000000-0000-4000-8000-000000000001')) FROM meeting_fixture), NULL::jsonb, 'a tutor cannot admit a guest through the AdminStaff host flow');
SELECT public.manual_meeting_host(session_id, '00000000-0000-0000-0000-000000000001', 'admit', room_id, p_visit_id => (
  SELECT id FROM public.manual_meeting_visits WHERE proof = '10000000-0000-4000-8000-000000000001'
)) FROM meeting_fixture;
SELECT ok((SELECT public.manual_meeting_guest(original_token, 'join', '10000000-0000-4000-8000-000000000001') ? 'room' FROM meeting_fixture), 'only the admitted visit is eligible to join');
SELECT ok((SELECT NOT (public.manual_meeting_guest(original_token, 'join', '10000000-0000-4000-8000-000000000002') ? 'room') FROM meeting_fixture), 'the other visit cannot use the first visit admission');

SET LOCAL ROLE authenticated;
SELECT is((SELECT public.change_manual_meeting(session_id, 'cancel') FROM meeting_fixture), 'cancelled', 'an admin can cancel a confirmed meeting');
RESET ROLE;
SELECT is((SELECT public.manual_meeting_guest(original_token, 'confirm') FROM meeting_fixture), NULL::jsonb, 'cancel immediately revokes confirmation');
SELECT is((SELECT public.manual_meeting_guest(original_token, 'wait', '10000000-0000-4000-8000-000000000001') FROM meeting_fixture), NULL::jsonb, 'cancel immediately revokes waiting');
SELECT is((SELECT count(*) FROM public.manual_meeting_visits WHERE session_id = (SELECT session_id FROM meeting_fixture)), 0::bigint, 'cancel clears pending visits');

SET LOCAL ROLE authenticated;
SELECT is((SELECT public.change_manual_meeting(session_id, 'restore') FROM meeting_fixture), 'confirmed', 'restoring preserves prior confirmation');
RESET ROLE;
UPDATE meeting_fixture f SET restored_token = (
  SELECT i.token FROM public.manual_meeting_invitations i WHERE i.session_id = f.session_id AND i.revoked_at IS NULL
);
SELECT ok((SELECT restored_token IS DISTINCT FROM original_token AND restored_token IS NOT NULL FROM meeting_fixture), 'restoration issues a fresh invitation');
SELECT is((SELECT public.manual_meeting_guest(original_token) FROM meeting_fixture), NULL::jsonb, 'restoring does not reopen the old invitation');

SET LOCAL ROLE authenticated;
SELECT is((SELECT public.save_manual_meeting(
  'CHECK_IN', '2030-01-02 00:00Z', '2030-01-02 01:00Z', 'in_person',
  '{}', ARRAY['60000000-0000-0000-0000-000000000001']::uuid[], ARRAY['00000000-0000-0000-0000-000000000001']::uuid[], '{}', NULL, session_id
) FROM meeting_fixture), (SELECT session_id FROM meeting_fixture), 'editing schedule and format preserves the session');
RESET ROLE;
SELECT is((SELECT public.manual_meeting_guest(restored_token)->>'status' FROM meeting_fixture), 'booked', 'the updated booking must be confirmed again');
SELECT is((SELECT public.manual_meeting_guest(restored_token, 'wait', '10000000-0000-4000-8000-000000000001')->>'format' FROM meeting_fixture), 'in_person', 'the current invitation follows a change to in-person format');
SELECT ok((SELECT NOT (public.manual_meeting_guest(restored_token) ? 'hostPresent') FROM meeting_fixture), 'in-person guests have no waiting-room details');
SELECT ok((SELECT retired_at IS NOT NULL FROM public.manual_meeting_rooms WHERE id = (SELECT room_id FROM meeting_fixture)), 'cancellation leaves durable room-retirement work');
SELECT is((SELECT public.manual_meeting_guest('m_invalid_token') IS NULL), true, 'unknown tokens cannot read a booking');
SELECT ok(NOT has_function_privilege('anon', 'public.manual_meeting_guest(text,text,uuid)', 'EXECUTE'), 'anon cannot bypass the guest API projection');
SELECT ok(NOT has_function_privilege('authenticated', 'public.manual_meeting_host(uuid,uuid,text,uuid,text,uuid)', 'EXECUTE'), 'authenticated clients cannot call the host service RPC');
SELECT ok(NOT has_table_privilege('authenticated', 'public.manual_meeting_invitations', 'SELECT'), 'user sessions cannot enumerate the invitation capabilities');

SET LOCAL ROLE authenticated;
SELECT is((SELECT public.change_manual_meeting(session_id, 'cancel') FROM meeting_fixture), 'cancelled', 'an admin can also cancel a booked meeting');
SELECT is((SELECT public.change_manual_meeting(session_id, 'restore') FROM meeting_fixture), 'booked', 'restoring a booked meeting does not confirm it');
RESET ROLE;
UPDATE meeting_fixture f SET restored_token = (
  SELECT i.token FROM public.manual_meeting_invitations i WHERE i.session_id = f.session_id AND i.revoked_at IS NULL AND i.recipient_kind = 'parent'
);
SET LOCAL ROLE authenticated;
SELECT public.save_manual_meeting(
  'CHECK_IN', '2030-01-02 00:00Z', '2030-01-02 01:00Z', 'in_person',
  '{}', '{}', ARRAY['00000000-0000-0000-0000-000000000001']::uuid[], '{}', NULL, session_id
) FROM meeting_fixture;
RESET ROLE;
SELECT is((SELECT public.manual_meeting_guest(restored_token) FROM meeting_fixture), NULL::jsonb, 'a removed recipient loses access');
UPDATE meeting_fixture f SET restored_token = (
  SELECT i.token FROM public.manual_meeting_invitations i WHERE i.session_id = f.session_id AND i.revoked_at IS NULL
);
SELECT public.create_tutor_log(session_id, '00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001') FROM meeting_fixture;
SELECT ok((SELECT completed_at IS NOT NULL AND confirmation IS NULL FROM public.manual_meetings WHERE session_id = (SELECT session_id FROM meeting_fixture)), 'a saved log completes without inventing confirmation');
SELECT is((SELECT public.manual_meeting_guest(restored_token) FROM meeting_fixture), NULL::jsonb, 'saving attendance closes an unconfirmed booking');
SELECT is((SELECT public.manual_meeting_guest(restored_token, 'confirm') FROM meeting_fixture), NULL::jsonb, 'completion prohibits subsequent confirmation');

SET LOCAL ROLE authenticated;
CREATE TEMP TABLE retirement_fixture AS
SELECT public.save_manual_meeting(
  'ADMIN_MEETING', '2020-01-01 00:00Z', '2020-01-01 01:00Z', 'online',
  '{}', ARRAY['60000000-0000-0000-0000-000000000001']::uuid[], '{}', '{}'
) AS session_id;
RESET ROLE;
ALTER TABLE retirement_fixture ADD COLUMN token text;
UPDATE retirement_fixture f SET token = (SELECT i.token FROM public.manual_meeting_invitations i WHERE i.session_id = f.session_id);
SELECT public.manual_meeting_host(session_id, '00000000-0000-0000-0000-000000000001', 'start') FROM retirement_fixture;
SET LOCAL ROLE authenticated;
SELECT public.retire_business_record('session', session_id) FROM retirement_fixture;
RESET ROLE;
SELECT is((SELECT public.manual_meeting_guest(token, 'confirm') FROM retirement_fixture), NULL::jsonb, 'retained Sessions cannot be confirmed');
SELECT is((SELECT public.manual_meeting_host(session_id, '00000000-0000-0000-0000-000000000001', 'start') FROM retirement_fixture), NULL::jsonb, 'retained Sessions cannot issue new media credentials');
SELECT ok((SELECT retired_at IS NOT NULL FROM public.manual_meeting_rooms WHERE session_id = (SELECT session_id FROM retirement_fixture)), 'retention schedules the existing private room for deletion');
SET LOCAL ROLE authenticated;
SELECT public.restore_business_record('session', session_id) FROM retirement_fixture;
RESET ROLE;
SELECT is((SELECT public.manual_meeting_guest(token) FROM retirement_fixture), NULL::jsonb, 'business record restoration does not revive a retired invitation');

SELECT * FROM finish();
ROLLBACK;
