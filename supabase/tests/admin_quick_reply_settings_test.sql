begin;
select plan(12);

insert into auth.users(id) values
  ('ac000000-0000-4000-8000-000000000201'),
  ('ac000000-0000-4000-8000-000000000202');
insert into public.staff(id,user_id,first_name,last_name,role,status) values
  ('ac000000-0000-4000-8000-000000000211','ac000000-0000-4000-8000-000000000201','Quick','Replies','ADMINSTAFF','ACTIVE');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"ac000000-0000-4000-8000-000000000201","role":"authenticated"}',true);
select results_eq(
  $$select enabled, default_model, mail_enabled, mail_model, messages_enabled, messages_model from public.admin_quick_reply_settings$$,
  $$values (true, 'gpt-6-luna'::text, true, null::text, true, null::text)$$,
  'quick replies default to Luna in both channels');
select set_config('test.admin_quick_reply_revision', (select revision::text from public.admin_quick_reply_settings), true);
select results_eq(
  $$update public.admin_quick_reply_settings set enabled=false, mail_enabled=false, messages_model='gpt-6.1-terra'
  returning enabled, mail_enabled, messages_model$$,
  $$values (false, false, 'gpt-6.1-terra'::text)$$,
  'active AdminStaff can turn off suggestions and save a channel model');
select isnt((select revision::text from public.admin_quick_reply_settings),
  current_setting('test.admin_quick_reply_revision'), 'saving replaces the settings revision');
with stale as (
  update public.admin_quick_reply_settings set enabled = true
  where revision = current_setting('test.admin_quick_reply_revision')::uuid
  returning id
)
select is((select count(*) from stale),0::bigint,'saving from a stale form cannot undo the switch');
select throws_ok($$update public.admin_quick_reply_settings set default_model='unsupported'$$,
  '23514', null, 'the global model must be supported');
select throws_ok($$update public.admin_quick_reply_settings set mail_model='unsupported'$$,
  '23514', null, 'the Mail model must be supported');
select throws_ok($$update public.admin_quick_reply_settings set messages_model='unsupported'$$,
  '23514', null, 'the Messages model must be supported');
do $$
begin
  delete from public.admin_quick_reply_settings;
exception when insufficient_privilege then
  null;
end;
$$;
select is((select count(*) from public.admin_quick_reply_settings),1::bigint,'browser users cannot delete the settings');

select set_config('request.jwt.claims','{"sub":"ac000000-0000-4000-8000-000000000201","role":"authenticated","client_id":"external-agent"}',true);
select is((select count(*) from public.admin_quick_reply_settings),0::bigint,'OAuth clients cannot read settings');
with changed as (update public.admin_quick_reply_settings set enabled = true returning id)
select is((select count(*) from changed),0::bigint,'OAuth clients cannot update settings');

select set_config('request.jwt.claims','{"sub":"ac000000-0000-4000-8000-000000000202","role":"authenticated"}',true);
select is((select count(*) from public.admin_quick_reply_settings),0::bigint,'non-staff cannot read settings');
with changed as (update public.admin_quick_reply_settings set enabled = true returning id)
select is((select count(*) from changed),0::bigint,'non-staff cannot update settings');

select * from finish();
rollback;
