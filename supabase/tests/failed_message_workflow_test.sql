BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT no_plan();

INSERT INTO public.contacts (id, phone_e164, contact_type)
VALUES ('fd587000-0000-4000-8000-000000000001', '+61400587001', 'OTHER');
INSERT INTO public.owned_numbers (id, phone_e164, provider)
VALUES ('fd587000-0000-4000-8000-000000000002', '+61400587002', 'TWILIO'),
       ('fd587000-0000-4000-8000-000000000003', '+61400587003', 'TWILIO');
INSERT INTO public.owned_numbers (id, alphanumeric_sender_id, provider, sender_type)
VALUES ('fd587000-0000-4000-8000-000000000011', 'Fixture587', 'TWILIO', 'ALPHANUMERIC');
INSERT INTO public.conversations (id, contact_id, owned_number_id)
VALUES ('fd587000-0000-4000-8000-000000000004', 'fd587000-0000-4000-8000-000000000001', 'fd587000-0000-4000-8000-000000000002'),
       ('fd587000-0000-4000-8000-000000000005', 'fd587000-0000-4000-8000-000000000001', 'fd587000-0000-4000-8000-000000000003');
INSERT INTO public.messages (id, conversation_id, direction, body, from_number_e164, to_number_e164, status, created_at)
VALUES ('fd587000-0000-4000-8000-000000000006', 'fd587000-0000-4000-8000-000000000004', 'OUTBOUND', 'Older failure', '+61400587002', '+61400587001', 'FAILED', now() - interval '2 hours'),
       ('fd587000-0000-4000-8000-000000000007', 'fd587000-0000-4000-8000-000000000005', 'INBOUND', 'Latest inbound', '+61400587001', '+61400587003', 'RECEIVED', now() - interval '1 hour');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT results_eq($$
  SELECT id FROM public.get_failed_inbox_conversations()
  WHERE contact_id = 'fd587000-0000-4000-8000-000000000001' ORDER BY id
$$, $$VALUES ('fd587000-0000-4000-8000-000000000004'::uuid), ('fd587000-0000-4000-8000-000000000005'::uuid)$$,
  'An older failure qualifies the contact and includes its other sender route for aggregation');

SELECT is((public.preview_staff_message_retry('fd587000-0000-4000-8000-000000000006')->'routes'->0->>'senderId')::uuid,
  'fd587000-0000-4000-8000-000000000002'::uuid, 'The original eligible sender is offered first');
SELECT ok(NOT (public.preview_staff_message_retry('fd587000-0000-4000-8000-000000000006')->'routes'
  @> '[{"senderId":"fd587000-0000-4000-8000-000000000011"}]'::jsonb),
  'A brand sender is not offered as an alternate phone number');
SELECT is((public.queue_staff_message_retry('fd587000-0000-4000-8000-000000000006',
  'fd587000-0000-4000-8000-000000000003', '+61400587001')->>'created')::boolean, true,
  'The confirmed retry creates a linked attempt from the selected alternate number');
SELECT is((public.queue_staff_message_retry('fd587000-0000-4000-8000-000000000006',
  'fd587000-0000-4000-8000-000000000002', '+61400587001')->>'created')::boolean, false,
  'A repeated request on a different route cannot create a second attempt');
SELECT is((SELECT count(*) FROM public.get_failed_inbox_conversations()
  WHERE contact_id = 'fd587000-0000-4000-8000-000000000001'), 2::bigint,
  'The source contact stays in Failed during the linked retry');
SELECT results_eq($$
  SELECT conversation_id, status, body FROM public.messages
  WHERE resent_from_message_id = 'fd587000-0000-4000-8000-000000000006'
$$, $$VALUES ('fd587000-0000-4000-8000-000000000005'::uuid, 'QUEUED', 'Older failure')$$,
  'The retry retains its own actual route and the original content');

SELECT is((SELECT count(*) FROM public.get_failed_inbox_conversations(NULL, ARRAY['fd587000-0000-4000-8000-000000000003'::uuid])
  WHERE contact_id = 'fd587000-0000-4000-8000-000000000001'), 0::bigint,
  'The alternate queued attempt does not turn its route into a separate failed conversation');

RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
SELECT ok(public.claim_staff_sms_retry((SELECT id FROM public.messages WHERE resent_from_message_id = 'fd587000-0000-4000-8000-000000000006')),
  'Exactly one dispatch can claim the queued SMS');
SELECT ok(public.record_staff_sms_retry_status((SELECT id FROM public.messages
  WHERE resent_from_message_id = 'fd587000-0000-4000-8000-000000000006'), 'SMfixtures587', 'QUEUED', '+61400587003'),
  'A correlated provider callback can record the SID before an HTTP acknowledgement');
UPDATE public.messages SET status = 'QUEUED' WHERE resent_from_message_id = 'fd587000-0000-4000-8000-000000000006';
SELECT ok(NOT public.claim_staff_sms_retry((SELECT id FROM public.messages WHERE resent_from_message_id = 'fd587000-0000-4000-8000-000000000006')),
  'A queued status cannot reopen a consumed dispatch claim');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
UPDATE public.messages SET status = 'FAILED' WHERE resent_from_message_id = 'fd587000-0000-4000-8000-000000000006';
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.get_failed_inbox_conversations(NULL, ARRAY['fd587000-0000-4000-8000-000000000003'::uuid])
  WHERE contact_id = 'fd587000-0000-4000-8000-000000000001'), 1::bigint, 'A terminal retry failure is visible on its actual route');
SELECT is((public.preview_staff_message_retry((SELECT id FROM public.messages
    WHERE resent_from_message_id = 'fd587000-0000-4000-8000-000000000006'))->'routes'->0->>'senderId')::uuid,
  'fd587000-0000-4000-8000-000000000003'::uuid, 'The terminal retry is actionable from its own original route');
RESET ROLE;
UPDATE public.messages SET status = 'SENT' WHERE resent_from_message_id = 'fd587000-0000-4000-8000-000000000006';
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM public.get_failed_inbox_conversations()
  WHERE contact_id = 'fd587000-0000-4000-8000-000000000001'), 0::bigint, 'The confirmed retry resolves its linked failure');
RESET ROLE;

INSERT INTO public.messages (id, conversation_id, direction, body, from_number_e164, to_number_e164, status, created_at, is_historical_import)
VALUES ('fd587000-0000-4000-8000-000000000008', 'fd587000-0000-4000-8000-000000000005', 'INBOUND', 'Exposed inbound', '+61400587001', '+61400587003', 'RECEIVED', now() + interval '1 minute', true),
       ('fd587000-0000-4000-8000-000000000009', 'fd587000-0000-4000-8000-000000000004', 'OUTBOUND', 'Latest failure', '+61400587002', '+61400587001', 'UNDELIVERED', now() + interval '2 minutes', false);
INSERT INTO public.messages (conversation_id, direction, body, from_number_e164, to_number_e164, status, scheduled_at)
VALUES ('fd587000-0000-4000-8000-000000000004', 'OUTBOUND', 'Future draft', '+61400587002', '+61400587001', 'SCHEDULED', now() + interval '1 hour');
INSERT INTO public.messages (conversation_id, direction, body, from_number_e164, to_number_e164, status, created_at, is_reaction)
VALUES ('fd587000-0000-4000-8000-000000000004', 'OUTBOUND', 'Reaction', '+61400587002', '+61400587001', 'SENT', now() + interval '3 minutes', true);
-- Route B has historical inbound only. Explicit removal must still expose B in Unread.
UPDATE public.messages SET is_historical_import = true WHERE id = 'fd587000-0000-4000-8000-000000000007';
INSERT INTO public.conversation_reads (conversation_id, staff_id, last_read_at)
SELECT c.id, public.current_staff_id(), now() FROM public.conversations c
WHERE c.id IN ('fd587000-0000-4000-8000-000000000004', 'fd587000-0000-4000-8000-000000000005')
ON CONFLICT (conversation_id, staff_id) DO UPDATE SET auto_read_message_id = NULL;

SET LOCAL ROLE authenticated;
SELECT throws_ok($$UPDATE public.messages SET hidden_from_thread_at = now() WHERE id = 'fd587000-0000-4000-8000-000000000009'$$,
  '42501', 'Use the failed-message workflow to change staff failure metadata', 'Removal metadata cannot be forged through ordinary writes');
SELECT is(public.hide_staff_failed_message('fd587000-0000-4000-8000-000000000009'),
  'fd587000-0000-4000-8000-000000000005'::uuid, 'Removing the tip exposes the inbound message on the other route');
SELECT is(public.get_unread_message_conversation_ids(ARRAY['fd587000-0000-4000-8000-000000000004'::uuid, 'fd587000-0000-4000-8000-000000000005'::uuid]),
  ARRAY['fd587000-0000-4000-8000-000000000005'::uuid], 'Only the exposed underlying sender route becomes unread');
SELECT is((SELECT count(*) FROM public.messages WHERE id = 'fd587000-0000-4000-8000-000000000009'
  AND body = 'Latest failure' AND hidden_from_thread_at IS NOT NULL AND hidden_from_thread_by = public.current_staff_id()),
  1::bigint, 'The removed message and its actor remain available to audit');
SELECT is((SELECT last_message_id FROM public.conversations WHERE id = 'fd587000-0000-4000-8000-000000000004'),
  'fd587000-0000-4000-8000-000000000006'::uuid, 'The removed route preview skips the reaction and scheduled placeholders');
SELECT is((SELECT count(*) FROM public.get_failed_inbox_conversations()
  WHERE contact_id = 'fd587000-0000-4000-8000-000000000001'), 0::bigint, 'A hidden failure no longer qualifies for Failed');

RESET ROLE;
INSERT INTO public.conversations (id, owned_number_id, is_group_chat, group_chat_id)
SELECT 'fd587000-0000-4000-8000-00000000000a', n.id, true, 'iMessage;+;failed-workflow-fixture'
FROM public.owned_numbers n WHERE n.provider = 'IMESSAGE' LIMIT 1;
INSERT INTO public.messages (id, conversation_id, direction, body, to_number_e164, status, is_announcement, announcement_batch_id)
VALUES ('fd587000-0000-4000-8000-00000000000b', 'fd587000-0000-4000-8000-00000000000a',
  'OUTBOUND', 'Synthetic personalized message', 'iMessage;+;failed-workflow-fixture', 'FAILED', true, 'fd587000-0000-4000-8000-00000000000c');
INSERT INTO public.message_attachments (message_id, storage_url, filename, mime_type, size_bytes)
VALUES ('fd587000-0000-4000-8000-00000000000b', 'http://fixture.invalid/attachment.pdf', 'attachment.pdf', 'application/pdf', 256);
SET LOCAL ROLE authenticated;
SELECT is(jsonb_array_length(public.preview_staff_message_retry('fd587000-0000-4000-8000-00000000000b')->'routes'), 1,
  'Only the original iMessage route can deliver the group attachment');
SELECT is((public.queue_staff_message_retry('fd587000-0000-4000-8000-00000000000b',
  (SELECT owned_number_id FROM public.conversations WHERE id = 'fd587000-0000-4000-8000-00000000000a'),
  'iMessage;+;failed-workflow-fixture')->>'created')::boolean, true, 'The iMessage retry is queued');
SELECT results_eq($$
  SELECT m.announcement_batch_id, m.is_announcement, m.body, a.storage_url FROM public.messages m
  JOIN public.message_attachments a ON a.message_id = m.id
  WHERE m.resent_from_message_id = 'fd587000-0000-4000-8000-00000000000b'
$$, $$VALUES ('fd587000-0000-4000-8000-00000000000c'::uuid, true, 'Synthetic personalized message', 'http://fixture.invalid/attachment.pdf')$$,
  'The retry keeps its announcement identity, personalized body and attachment');
SELECT is((SELECT count(*) FROM public.get_announcement_recipient_attempts(ARRAY['fd587000-0000-4000-8000-00000000000b'::uuid])
  WHERE status = 'QUEUED'), 1::bigint, 'Announcement status resolves the persisted linked attempt');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT is((SELECT claim->'payload'->>'chatId' FROM public.claim_imessage_commands('dev587-synthetic-test', 100) claim
  WHERE claim->'payload'->>'text' = 'Synthetic personalized message'), 'iMessage;+;failed-workflow-fixture',
  'The connector claim sends the pinned group destination');
RESET ROLE;

INSERT INTO public.messages (id, conversation_id, direction, body, from_number_e164, to_number_e164, status, message_sid, twilio_reported_sender_address)
VALUES ('fd587000-0000-4000-8000-00000000000d','fd587000-0000-4000-8000-000000000004','OUTBOUND','Fixture actual Twilio route',
  '+61400587002','+61400587001','FAILED','SMprior587','+61400587003');
SET LOCAL ROLE authenticated;
SELECT is((public.preview_staff_message_retry('fd587000-0000-4000-8000-00000000000d')->>'originalSenderId')::uuid,
  'fd587000-0000-4000-8000-000000000003'::uuid, 'Use the provider-reported sender of a Messaging Service send');
SELECT is(public.queue_rejected_announcement_recipient('fd587000-0000-4000-8000-00000000000e','fd587000-0000-4000-8000-00000000000f',
  'fd587000-0000-4000-8000-000000000001','fd587000-0000-4000-8000-000000000002','+61400587001','Fresh reviewed announcement'),
  'fd587000-0000-4000-8000-00000000000e'::uuid, 'A rejected recipient can queue with the shared protected route');
SELECT is(public.queue_rejected_announcement_recipient('fd587000-0000-4000-8000-000000000010','fd587000-0000-4000-8000-00000000000f',
  'fd587000-0000-4000-8000-000000000001','fd587000-0000-4000-8000-000000000002','+61400587001','Fresh reviewed announcement'),
  'fd587000-0000-4000-8000-00000000000e'::uuid, 'Even a second candidate ID cannot queue the same rejected recipient twice');
RESET ROLE;
UPDATE public.contacts SET is_opted_out = TRUE WHERE id = 'fd587000-0000-4000-8000-000000000001';
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SET LOCAL ROLE service_role;
SELECT ok(NOT public.claim_staff_sms_retry('fd587000-0000-4000-8000-00000000000e'),
  'A changed opt-out after queueing a fresh announcement blocks provider dispatch');
RESET ROLE;
SELECT CASE WHEN to_regclass('cron.job') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net')
  THEN results_eq($$ SELECT jobname::text FROM cron.job WHERE jobname = 'dispatch-queued-staff-sms-retries' AND active $$,
    $$ VALUES ('dispatch-queued-staff-sms-retries') $$, 'The durable background dispatcher is scheduled')
  ELSE has_function('private', 'dispatch_queued_staff_sms_retries', ARRAY[]::text[],
    'The background dispatcher exists on local stacks that omit cron or pg_net')
END;

SELECT * FROM finish();
ROLLBACK;
