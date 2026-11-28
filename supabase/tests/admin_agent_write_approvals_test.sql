begin;
select plan(11);

insert into auth.users(id) values
  ('ac390000-0000-4000-8000-000000000001'),
  ('ac390000-0000-4000-8000-000000000002');
insert into public.staff(id,user_id,first_name,last_name,role,status) values
  ('ac390000-0000-4000-8000-000000000011','ac390000-0000-4000-8000-000000000001','Agent','Approver','ADMINSTAFF','ACTIVE'),
  ('ac390000-0000-4000-8000-000000000012','ac390000-0000-4000-8000-000000000002','Agent','Other','ADMINSTAFF','ACTIVE');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"ac390000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select throws_ok($$select public.propose_admin_agent_write(
  'ac390000-0000-4000-8000-000000000021','reply', 'create_admin_task',null,null,
  '{"title":"Agent approval SQL fixture"}','[]','Create a task',null,null,'low')$$,
  '42501','Agent write tool disabled','absent settings disable a tool');

insert into public.admin_agent_write_tools(tool_name,enabled)
  values ('create_admin_task',true), ('change_admin_task',true)
  on conflict (tool_name) do update set enabled=true,updated_by=auth.uid();
select lives_ok($$select public.propose_admin_agent_write(
  'ac390000-0000-4000-8000-000000000021','reply','create_admin_task',null,null,
  '{"title":"Agent approval SQL fixture"}','[]','Create a task',null,null,'low')$$,
  'proposing a create records the conversation');
select is((select reasoning_effort from public.admin_ai_chat_threads where id='ac390000-0000-4000-8000-000000000021'),
  'low','new chat reasoning survives a proposal as its first response');
select is((select count(*) from public.tasks where title='Agent approval SQL fixture'),0::bigint,'proposing performs no write');
create temporary table approvals as select id,thread_id from public.admin_agent_write_proposals where thread_id='ac390000-0000-4000-8000-000000000021';

select set_config('request.jwt.claims','{"sub":"ac390000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select throws_ok($$select public.decide_admin_agent_write(id,thread_id,true) from approvals$$,
  '42501','Conversation unavailable','another active admin cannot approve a private proposal');
select set_config('request.jwt.claims','{"sub":"ac390000-0000-4000-8000-000000000001","role":"authenticated","client_id":"external-agent"}',true);
select throws_ok($$select public.decide_admin_agent_write(id,thread_id,true) from approvals$$,
  '42501',null,'an OAuth client cannot approve an embedded Agent proposal');
select set_config('request.jwt.claims','{"sub":"ac390000-0000-4000-8000-000000000001","role":"authenticated"}',true);

select is((select public.decide_admin_agent_write(id,thread_id,true) from approvals),'applied','approval runs the existing work-item mutation');
select is((select public.decide_admin_agent_write(id,thread_id,true) from approvals),'applied','replaying returns the same outcome');
select is((select count(*) from public.tasks where title='Agent approval SQL fixture'),1::bigint,'a replay cannot create a duplicate');

create temporary table updates as select public.propose_admin_agent_write(
  'ac390000-0000-4000-8000-000000000022','reply','change_admin_task',id,admin_revision,
  '{"title":"Agent approval stale title"}','[]','Rename the task',null,null,null) as id
  from public.tasks where title='Agent approval SQL fixture';
select public.admin_work_item_change('task',id,admin_revision,'agent-sql-manual-change',
  '{"title":"Agent approval manual title"}') is not null
  from public.tasks where title='Agent approval SQL fixture';
select is((select public.decide_admin_agent_write(id,'ac390000-0000-4000-8000-000000000022',true) from updates),
  'failed','a stale revision cannot overwrite a newer edit');
select is((select count(*) from public.tasks where title='Agent approval manual title'),1::bigint,'the newer edit remains intact');

select * from finish();
rollback;
