begin;
select plan(13);

insert into auth.users(id) values
  ('ac000000-0000-4000-8000-000000000201'),
  ('ac000000-0000-4000-8000-000000000202');
insert into public.staff(id,user_id,first_name,last_name,role,status) values
  ('ac000000-0000-4000-8000-000000000211','ac000000-0000-4000-8000-000000000201','Quick','Replies','ADMINSTAFF','ACTIVE');

insert into public.ucat_ai_generation_providers(id, name, provider_key, base_url, secret_env_var_name)
values ('ac000000-0000-4000-8000-000000000221', 'Fixture OpenAI', 'quick-reply-fixture',
        'https://api.openai.com/v1', 'OPENAI_API_KEY');
insert into public.ucat_ai_generation_model_profiles(id, name, provider_id, model)
values ('ac000000-0000-4000-8000-000000000222', 'Fixture model',
        'ac000000-0000-4000-8000-000000000221', 'fixture-model');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"ac000000-0000-4000-8000-000000000201","role":"authenticated"}',true);
select results_eq(
  $$select enabled, default_model_profile_id, mail_enabled, mail_model_profile_id, messages_enabled, messages_model_profile_id from public.admin_quick_reply_settings$$,
  $$values (true, null::uuid, true, null::uuid, true, null::uuid)$$,
  'quick replies inherit the Staff Chat profile by default');
select set_config('test.admin_quick_reply_revision', (select revision::text from public.admin_quick_reply_settings), true);
select results_eq(
  $$update public.admin_quick_reply_settings set enabled=false, mail_enabled=false, messages_model_profile_id='ac000000-0000-4000-8000-000000000222'
  returning enabled, mail_enabled, messages_model_profile_id$$,
  $$values (false, false, 'ac000000-0000-4000-8000-000000000222'::uuid)$$,
  'active AdminStaff can turn off suggestions and save a channel model');
select isnt((select revision::text from public.admin_quick_reply_settings),
  current_setting('test.admin_quick_reply_revision'), 'saving replaces the settings revision');
with stale as (
  update public.admin_quick_reply_settings set enabled = true
  where revision = current_setting('test.admin_quick_reply_revision')::uuid
  returning id
)
select is((select count(*) from stale),0::bigint,'saving from a stale form cannot undo the switch');
select throws_ok($$update public.admin_quick_reply_settings set default_model_profile_id='ac000000-0000-4000-8000-000000000299'$$,
  '23503', null, 'the global model must reference an existing profile');
select throws_ok($$update public.admin_quick_reply_settings set mail_model_profile_id='ac000000-0000-4000-8000-000000000299'$$,
  '23503', null, 'the Mail model must reference an existing profile');
select throws_ok($$update public.admin_quick_reply_settings set messages_model_profile_id='ac000000-0000-4000-8000-000000000299'$$,
  '23503', null, 'the Messages model must reference an existing profile');
do $$
begin
  delete from public.admin_quick_reply_settings;
exception when insufficient_privilege then
  null;
end;
$$;
select is((select count(*) from public.admin_quick_reply_settings),1::bigint,'browser users cannot delete the settings');
reset role;
delete from public.ucat_ai_generation_model_profiles where id = 'ac000000-0000-4000-8000-000000000222';
select is((select messages_model_profile_id from public.admin_quick_reply_settings),null::uuid,'deleting a profile restores inheritance');
set local role authenticated;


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
