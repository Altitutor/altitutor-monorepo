begin;
select plan(6);

insert into public.email_mailbox_identity(singleton,address) values (true,'admin@development.altitutor.com')
on conflict (singleton) do nothing;
insert into public.email_threads(id) values ('agent-correspondence-fixture');
insert into public.email_messages(id,thread_id,occurred_at,data) values
  ('agent-correspondence-inbound','agent-correspondence-fixture',now(),
   '{"sender":"lead@example.test","subject":"Tutoring question","bodyText":"Interested in another subject","draft":false}'),
  ('agent-correspondence-draft','agent-correspondence-fixture',now(),
   '{"sender":"lead@example.test","bodyText":"Draft","draft":true}');
insert into public.email_messages(id,thread_id,occurred_at,data)
select 'agent-correspondence-outbound','agent-correspondence-fixture',now(),
  jsonb_build_object('sender',address,'bodyText','Thanks for asking','draft',false)
from public.email_mailbox_identity;
insert into public.onboarding_emails(id,conversation_id,subject,body_text,sender,recipients,occurred_at,direction)
values ('agent-correspondence-inbound','agent-correspondence-fixture','Tutoring question',
  'Interested in another subject','lead@example.test','{}',now(),'inbound');

select ok(has_table_privilege('admin_reporting_reader','admin_reporting.correspondence','select'),'the scoped reader can query correspondence');
select is((select count(*) from admin_reporting.correspondence where id='agent-correspondence-inbound'),
  1::bigint,'mail mirrored for onboarding is indexed once');
select is((select direction from admin_reporting.correspondence where id='agent-correspondence-inbound'),
  'inbound','shared mailbox messages from a lead are inbound');
select is((select direction from admin_reporting.correspondence where id='agent-correspondence-outbound'),
  'outbound','own mailbox messages are outbound');
select is((select body_text from admin_reporting.correspondence where id='agent-correspondence-inbound'),
  'Interested in another subject','correspondence exposes text evidence to the reporting reader');
select is((select count(*) from admin_reporting.correspondence where id='agent-correspondence-draft'),
  0::bigint,'mailbox drafts are excluded');

select * from finish();
rollback;
