BEGIN;
SELECT plan(46);
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

CREATE TEMP TABLE badge_baseline AS SELECT public.get_unread_contact_conversation_count() AS count;

INSERT INTO public.staff (id, first_name, last_name, role, status)
VALUES ('fa740000-0000-4000-8000-000000000080', 'Reply', 'Sender', 'ADMINSTAFF', 'ACTIVE');
INSERT INTO public.contacts (id, phone_e164, contact_type)
VALUES ('fa740000-0000-4000-8000-000000000081', '+61400999980', 'OTHER');
INSERT INTO public.owned_numbers (id, phone_e164, provider)
VALUES ('fa740000-0000-4000-8000-000000000082', '+61400999981', 'TWILIO');
INSERT INTO public.conversations (id, contact_id, owned_number_id)
VALUES ('fa740000-0000-4000-8000-000000000083', 'fa740000-0000-4000-8000-000000000081', 'fa740000-0000-4000-8000-000000000082');
INSERT INTO public.messages (conversation_id, direction, body, from_number_e164, to_number_e164, status, created_at)
VALUES ('fa740000-0000-4000-8000-000000000083', 'INBOUND', 'Question', '+61400999980', '+61400999981', 'RECEIVED', now() - interval '2 minutes');
INSERT INTO public.messages (id, conversation_id, direction, body, from_number_e164, to_number_e164, status, created_by_staff_id, created_at)
VALUES ('fa740000-0000-4000-8000-000000000084', 'fa740000-0000-4000-8000-000000000083', 'OUTBOUND', 'Reply', '+61400999981', '+61400999980', 'QUEUED', 'fa740000-0000-4000-8000-000000000080', now() - interval '1 minute');

SELECT is((SELECT count(*) FROM public.conversation_reads WHERE conversation_id = 'fa740000-0000-4000-8000-000000000083'), 0::bigint, 'queueing does not mark read');
SELECT is(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid]), ARRAY['fa740000-0000-4000-8000-000000000083'::uuid], 'outbound queueing does not hide unread');
SELECT is(public.get_unread_contact_conversation_count(), (SELECT count + 1 FROM badge_baseline), 'navbar still counts the queued reply as unread');
UPDATE public.messages SET status = 'SENDING' WHERE id = 'fa740000-0000-4000-8000-000000000084';
SELECT is((SELECT count(*) FROM public.conversation_reads WHERE conversation_id = 'fa740000-0000-4000-8000-000000000083'), 0::bigint, 'sending does not mark read');
UPDATE public.messages SET status = 'FAILED' WHERE id = 'fa740000-0000-4000-8000-000000000084';
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'failed reply stays unread');
UPDATE public.messages SET status = 'UNDELIVERED' WHERE id = 'fa740000-0000-4000-8000-000000000084';
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'undelivered reply stays unread');
SET LOCAL ROLE service_role;
UPDATE public.messages SET status = 'SENT' WHERE id = 'fa740000-0000-4000-8000-000000000084';
RESET ROLE;
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 0, 'provider-confirmed send marks read');
SELECT is(public.get_unread_contact_conversation_count(), (SELECT count FROM badge_baseline), 'navbar clears only after send confirmation');
SELECT is((SELECT auto_read_message_id FROM public.conversation_reads WHERE conversation_id = 'fa740000-0000-4000-8000-000000000083'), 'fa740000-0000-4000-8000-000000000084'::uuid, 'read records which reply cleared it');
UPDATE public.messages SET status = 'DELIVERED' WHERE id = 'fa740000-0000-4000-8000-000000000084';
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 0, 'delivered stays read');
UPDATE public.messages SET status = 'UNDELIVERED' WHERE id = 'fa740000-0000-4000-8000-000000000084';
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'late failure restores automatic unread');
UPDATE public.messages SET status = 'SENT' WHERE id = 'fa740000-0000-4000-8000-000000000084';
UPDATE public.conversation_reads SET auto_read_message_id = null, last_read_at = now() WHERE conversation_id = 'fa740000-0000-4000-8000-000000000083';
UPDATE public.messages SET status = 'UNDELIVERED' WHERE id = 'fa740000-0000-4000-8000-000000000084';
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 0, 'manual read survives delivery failure');
DELETE FROM public.conversation_reads WHERE conversation_id = 'fa740000-0000-4000-8000-000000000083';
INSERT INTO public.messages (conversation_id, direction, body, from_number_e164, to_number_e164, status, created_at)
VALUES ('fa740000-0000-4000-8000-000000000083', 'INBOUND', 'New question', '+61400999980', '+61400999981', 'RECEIVED', now());
UPDATE public.messages SET status = 'SENT' WHERE id = 'fa740000-0000-4000-8000-000000000084';
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'late confirmation does not read a newer inbound');

-- Newer successful replies own the read marker, so an older failure cannot undo them.
INSERT INTO public.messages (id, conversation_id, direction, body, from_number_e164, to_number_e164, status, created_by_staff_id, created_at)
VALUES ('fa740000-0000-4000-8000-000000000085', 'fa740000-0000-4000-8000-000000000083', 'OUTBOUND', 'New reply', '+61400999981', '+61400999980', 'DELIVERED', 'fa740000-0000-4000-8000-000000000080', now() + interval '1 second');
UPDATE public.messages SET status = 'FAILED' WHERE id = 'fa740000-0000-4000-8000-000000000084';
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 0, 'older failure does not undo a newer successful reply');
DELETE FROM public.conversation_reads WHERE conversation_id = 'fa740000-0000-4000-8000-000000000083';
INSERT INTO public.messages (conversation_id, direction, body, from_number_e164, to_number_e164, status, created_by_staff_id, is_reaction, is_historical_import)
VALUES
('fa740000-0000-4000-8000-000000000083', 'OUTBOUND', 'Reaction', '+61400999981', '+61400999980', 'SENT', 'fa740000-0000-4000-8000-000000000080', true, false),
('fa740000-0000-4000-8000-000000000083', 'OUTBOUND', 'History', '+61400999981', '+61400999980', 'SENT', 'fa740000-0000-4000-8000-000000000080', false, true),
('fa740000-0000-4000-8000-000000000083', 'OUTBOUND', 'Device', '+61400999981', '+61400999980', 'SENT', null, false, false);
SELECT is((SELECT count(*) FROM public.conversation_reads WHERE conversation_id = 'fa740000-0000-4000-8000-000000000083'), 0::bigint, 'reactions, history and device sends do not auto read');

INSERT INTO public.automation_rules (id, name, entity_type, event_names)
VALUES ('fa740000-0000-4000-8000-000000000090', 'Unread fixture rule', 'students', ARRAY['student.created']);
INSERT INTO public.automation_actions (id, rule_id, action_type, action_config)
VALUES ('fa740000-0000-4000-8000-000000000091', 'fa740000-0000-4000-8000-000000000090', 'SEND_MESSAGE', '{}');
INSERT INTO public.automation_executions (id, rule_id, entity_type, entity_id, event_type, source_key, status)
VALUES ('fa740000-0000-4000-8000-000000000092', 'fa740000-0000-4000-8000-000000000090', 'students',
  'fa740000-0000-4000-8000-000000000081', 'student.created', 'dev586-unread-fixture', 'PROCESSING');
INSERT INTO public.messages (id, conversation_id, direction, body, to_number_e164, status)
VALUES ('fa740000-0000-4000-8000-000000000086', 'fa740000-0000-4000-8000-000000000083',
  'OUTBOUND', 'Fictional system reminder', '+61400999978', 'QUEUED');
INSERT INTO public.automation_message_deliveries (execution_id, action_id, contact_id, message_id)
VALUES ('fa740000-0000-4000-8000-000000000092', 'fa740000-0000-4000-8000-000000000091',
  'fa740000-0000-4000-8000-000000000081', 'fa740000-0000-4000-8000-000000000086');
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'queued system reminder preserves Unread');
UPDATE public.messages SET status = 'SENT' WHERE id = 'fa740000-0000-4000-8000-000000000086';
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'confirmed system reminder preserves Unread');
SELECT is(public.get_unread_contact_conversation_count(), (SELECT count + 1 FROM badge_baseline), 'confirmed system reminder preserves the badge');

INSERT INTO public.messages (id, conversation_id, direction, body, from_number_e164, to_number_e164,
  status, created_by_staff_id, is_announcement, announcement_batch_id)
VALUES ('fa740000-0000-4000-8000-000000000087', 'fa740000-0000-4000-8000-000000000083', 'OUTBOUND',
  'Fictional announcement', '+61400999981', '+61400999980', 'QUEUED', 'fa740000-0000-4000-8000-000000000080',
  true, 'fa740000-0000-4000-8000-000000000093');
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'queued announcement preserves Unread');
SET LOCAL ROLE service_role;
UPDATE public.messages SET status = 'DELIVERED' WHERE id = 'fa740000-0000-4000-8000-000000000087';
RESET ROLE;
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'delivered staff-launched announcement preserves Unread');
SELECT is(public.get_unread_contact_conversation_count(), (SELECT count + 1 FROM badge_baseline), 'delivered announcement preserves the badge');
SELECT is((SELECT created_by_staff_id FROM public.messages WHERE id = 'fa740000-0000-4000-8000-000000000087'),
  'fa740000-0000-4000-8000-000000000080'::uuid, 'the announcement retains staff attribution');
DELETE FROM public.conversation_reads WHERE auto_read_message_id = 'fa740000-0000-4000-8000-000000000087';

-- Simulate the provider rejecting the original destination and staff approving recovery to the current fixture phone.
UPDATE public.messages SET status = 'FAILED', error_code = 21211 WHERE id = 'fa740000-0000-4000-8000-000000000086';
CREATE TEMP TABLE approved_recovery AS
SELECT (public.prepare_automation_message_recovery('fa740000-0000-4000-8000-000000000086',
  'fa740000-0000-4000-8000-000000000080', 'fa740000-0000-4000-8000-000000000081', '+61400999980')->>'messageId')::uuid AS id;
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'queued approved recovery preserves Unread');
UPDATE public.messages SET status = 'SENT', message_sid = 'SMfictional586' WHERE id = (SELECT id FROM approved_recovery);
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'confirmed approved recovery preserves Unread');
SELECT is(public.get_unread_contact_conversation_count(), (SELECT count + 1 FROM badge_baseline), 'confirmed approved recovery preserves the badge');
SELECT is((SELECT created_by_staff_id FROM public.messages WHERE id = (SELECT id FROM approved_recovery)),
  'fa740000-0000-4000-8000-000000000080'::uuid, 'the recovery retains its approving staff member');
UPDATE public.messages SET status = 'UNDELIVERED', error_code = 30003 WHERE id = (SELECT id FROM approved_recovery);
UPDATE public.messages SET status = 'SENT' WHERE id = (SELECT id FROM approved_recovery);
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'late provider acknowledgement preserves Unread');

-- A further staff retry inherits the original automated purpose even on another provider and conversation route.
UPDATE public.owned_numbers SET phone_e164 = '+61400999979' WHERE provider = 'IMESSAGE';
CREATE TEMP TABLE alternate_retry AS
SELECT (public.queue_staff_message_retry((SELECT id FROM approved_recovery),
  (SELECT id FROM public.owned_numbers WHERE provider = 'IMESSAGE'), '+61400999980')->>'messageId')::uuid AS id;
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'queued alternate-provider retry preserves Unread');
UPDATE public.messages SET status = 'DELIVERED' WHERE id = (SELECT id FROM alternate_retry);
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'alternate-provider confirmation preserves Unread on the original route');
SELECT is(public.get_unread_contact_conversation_count(), (SELECT count + 1 FROM badge_baseline), 'alternate-provider confirmation preserves the badge');
SELECT is((SELECT staff_retry_provider FROM public.messages WHERE id = (SELECT id FROM alternate_retry)), 'IMESSAGE', 'the retry records the alternate delivery provider');
SELECT is((SELECT created_by_staff_id FROM public.messages WHERE id = (SELECT id FROM alternate_retry)),
  public.current_staff_id(), 'the alternate-provider retry retains the staff actor');

-- The regular staff retry also works without a dedicated recovery record or retained automation ledger.
INSERT INTO public.automation_executions (id, rule_id, entity_type, entity_id, event_type, source_key, status)
VALUES ('fa740000-0000-4000-8000-000000000094', 'fa740000-0000-4000-8000-000000000090', 'students',
  'fa740000-0000-4000-8000-000000000081', 'student.created', 'dev586-standard-retry', 'PROCESSING');
INSERT INTO public.messages (id, conversation_id, direction, body, from_number_e164, to_number_e164, status)
VALUES ('fa740000-0000-4000-8000-000000000088', 'fa740000-0000-4000-8000-000000000083',
  'OUTBOUND', 'Fictional failed reminder', '+61400999981', '+61400999980', 'FAILED');
INSERT INTO public.automation_message_deliveries (execution_id, action_id, contact_id, message_id)
VALUES ('fa740000-0000-4000-8000-000000000094', 'fa740000-0000-4000-8000-000000000091',
  'fa740000-0000-4000-8000-000000000081', 'fa740000-0000-4000-8000-000000000088');
CREATE TEMP TABLE standard_automated_retry AS
SELECT (public.queue_staff_message_retry('fa740000-0000-4000-8000-000000000088',
  'fa740000-0000-4000-8000-000000000082', '+61400999980')->>'messageId')::uuid AS id;
DELETE FROM public.automation_rules WHERE id = 'fa740000-0000-4000-8000-000000000090';
UPDATE public.messages SET status = 'SENT' WHERE id = (SELECT id FROM standard_automated_retry);
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'standard automated retry preserves Unread after rule deletion');
SELECT is(public.get_unread_contact_conversation_count(), (SELECT count + 1 FROM badge_baseline), 'standard automated retry preserves the badge after rule deletion');
SELECT is((SELECT created_by_staff_id FROM public.messages WHERE id = (SELECT id FROM standard_automated_retry)),
  public.current_staff_id(), 'standard automated retry keeps the approving staff member');

-- Match the authenticated Messages upsert and delete for explicit read state.
SET LOCAL ROLE authenticated;
INSERT INTO public.conversation_reads (conversation_id, staff_id, last_read_message_id, last_read_at, auto_read_message_id)
SELECT conversation_id, public.current_staff_id(), id, now(), null FROM public.messages
WHERE conversation_id = 'fa740000-0000-4000-8000-000000000083' AND direction = 'INBOUND'
ORDER BY created_at DESC LIMIT 1
ON CONFLICT (conversation_id, staff_id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at, auto_read_message_id = null;
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 0, 'explicit staff read clears Unread after automated activity');
DELETE FROM public.conversation_reads WHERE conversation_id = 'fa740000-0000-4000-8000-000000000083';
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'explicit staff unread restores Unread');
RESET ROLE;
SELECT is(public.get_unread_contact_conversation_count(), (SELECT count + 1 FROM badge_baseline), 'explicit staff unread restores the badge');

INSERT INTO public.messages (id, conversation_id, direction, body, from_number_e164, to_number_e164, status, created_by_staff_id)
VALUES ('fa740000-0000-4000-8000-000000000089', 'fa740000-0000-4000-8000-000000000083',
  'OUTBOUND', 'Fictional failed human reply', '+61400999981', '+61400999980', 'FAILED', 'fa740000-0000-4000-8000-000000000080');
CREATE TEMP TABLE human_retry AS
SELECT (public.queue_staff_message_retry('fa740000-0000-4000-8000-000000000089',
  'fa740000-0000-4000-8000-000000000082', '+61400999980')->>'messageId')::uuid AS id;
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'queued human reply retry preserves Unread');
UPDATE public.messages SET status = 'SENT' WHERE id = (SELECT id FROM human_retry);
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 0, 'confirmed human reply retry clears Unread');
DELETE FROM public.conversation_reads WHERE auto_read_message_id = (SELECT id FROM human_retry);

-- A direct Messages.app reply has a provider GUID and no connector command or AdminWeb author.
INSERT INTO public.messages (id, conversation_id, direction, body, from_number_e164, to_number_e164, status, imessage_guid)
SELECT 'fa740000-0000-4000-8000-00000000008a', conversation_id, 'OUTBOUND',
  'Fictional direct Mac reply', '+61400999979', '+61400999980', 'FAILED', 'fixture-direct-mac-reply-586'
FROM public.messages WHERE id = (SELECT id FROM alternate_retry);
CREATE TEMP TABLE direct_mac_retry AS
SELECT (public.queue_staff_message_retry('fa740000-0000-4000-8000-00000000008a',
  'fa740000-0000-4000-8000-000000000082', '+61400999980')->>'messageId')::uuid AS id;
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'queued direct Mac reply retry preserves Unread');
UPDATE public.messages SET status = 'SENT' WHERE id = (SELECT id FROM direct_mac_retry);
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 0, 'confirmed retry of a direct Mac reply clears Unread');
DELETE FROM public.conversation_reads WHERE auto_read_message_id = (SELECT id FROM direct_mac_retry);

-- Both human and automated iMessage sends could have this shape before connector commands existed.
INSERT INTO public.messages (id, conversation_id, direction, body, from_number_e164, to_number_e164, status, imessage_guid, created_at)
SELECT 'fa740000-0000-4000-8000-00000000008b', conversation_id, 'OUTBOUND',
  'Fictional legacy message', '+61400999979', '+61400999980', 'FAILED', 'fixture-legacy-imessage-586', '2026-07-01 00:00:00+00'
FROM public.messages WHERE id = (SELECT id FROM alternate_retry);
CREATE TEMP TABLE legacy_mac_retry AS
SELECT (public.queue_staff_message_retry('fa740000-0000-4000-8000-00000000008b',
  'fa740000-0000-4000-8000-000000000082', '+61400999980')->>'messageId')::uuid AS id;
UPDATE public.messages SET status = 'SENT' WHERE id = (SELECT id FROM legacy_mac_retry);
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY['fa740000-0000-4000-8000-000000000083'::uuid])), 1, 'confirmed retry with ambiguous pre-connector origin preserves Unread');

UPDATE public.conversations SET contact_id = null, is_group_chat = true, group_chat_id = 'reply-test-group' WHERE id = 'fa740000-0000-4000-8000-000000000083';
INSERT INTO public.messages (conversation_id, direction, body, from_number_e164, to_number_e164, status, created_by_staff_id, created_at)
VALUES ('fa740000-0000-4000-8000-000000000083', 'OUTBOUND', 'Group reply', '+61400999981', '+61400999980', 'SENT', 'fa740000-0000-4000-8000-000000000080', now() + interval '2 seconds');
SELECT is((SELECT count(*) FROM public.conversation_reads WHERE conversation_id = 'fa740000-0000-4000-8000-000000000083'), 1::bigint, 'successful group reply marks group read');
SELECT is(cardinality(public.get_unread_message_conversation_ids(ARRAY[]::uuid[])), 0, 'empty list returns no unread conversations');
SELECT throws_ok($$SELECT public.get_unread_message_conversation_ids() FROM (SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}', true)) AS claims$$, 'P0001', 'not authorized', 'tutors cannot query admin unread state');
SELECT * FROM finish();
ROLLBACK;
