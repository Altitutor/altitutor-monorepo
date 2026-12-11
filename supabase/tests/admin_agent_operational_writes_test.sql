begin;
select no_plan();

create function pg_temp.propose(thread text, tool text, target uuid, properties jsonb)
returns uuid language sql as $$
  select public.propose_admin_agent_write(md5(thread)::uuid,'reply',tool,target,
    case when target is not null then 0 end,properties,'[]','Fictional DEV-532 fixture',null,null,null);
$$;

create function pg_temp.use_fictional_default_card(p_student uuid)
returns void language sql as $$
  update public.students_billing set auto_bill_enabled=true where student_id=p_student;
  insert into public.student_payment_methods(id,student_id,stripe_payment_method_id,card_brand,card_country,card_last4,
    card_exp_month,card_exp_year,is_default)
  select gen_random_uuid(),p_student,'pm_dev532_' || p_student,'visa','AU','2345',12,2032,true
  where not exists(select 1 from public.student_payment_methods where student_id=p_student and is_default);
$$;

create function pg_temp.decide(thread text, approve boolean default true)
returns text language sql as $$
  select public.decide_admin_agent_write(id, thread_id, approve)
  from public.admin_agent_write_proposals where thread_id = md5(thread)::uuid;
$$;

insert into public.staff(id,first_name,last_name,role,status) values
 ('a5320000-0000-4000-8000-000000000001','Fictional','Replacement','TUTOR','ACTIVE');

insert into public.sessions(id,type,class_id,subject_id,billing_type,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000002','CLASS',c.id,c.subject_id,'CLASS',
  now()+interval '10 days',now()+interval '10 days 1 hour','ACTIVE'
from public.classes c where c.id = '20000000-0000-0000-0000-000000000001';

insert into public.sessions_staff(id,session_id,staff_id,type)
values ('a5320000-0000-4000-8000-000000000003','a5320000-0000-4000-8000-000000000002',
  '00000000-0000-0000-0000-000000000010','SECONDARY_TUTOR') on conflict (session_id,staff_id) do nothing;

insert into public.classes_students(id,class_id,student_id,enrolled_at,enrolled_by)
values ('a5320000-0000-4000-8000-000000000004','20000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000010',now()-interval '1 day','00000000-0000-0000-0000-000000000001');
insert into public.sessions_students(id,session_id,student_id,planned_absence,absence_billing_treatment)
values ('a5320000-0000-4000-8000-000000000005','a5320000-0000-4000-8000-000000000002',
  '10000000-0000-0000-0000-000000000010',true,'charge')
on conflict (session_id,student_id) do update set planned_absence=true,absence_billing_treatment='charge';
create temporary table keep_charge_fixture as
select id from public.sessions_students where session_id = 'a5320000-0000-4000-8000-000000000002'
  and student_id = '10000000-0000-0000-0000-000000000010';
insert into public.invoices(id,student_id,stripe_invoice_id,invoice_date,amount_due_cents,amount_paid_cents,currency,status)
values ('a5320000-0000-4000-8000-000000000006','10000000-0000-0000-0000-000000000010',
  'in_fictional_dev532',current_date,7000,0,'AUD','open');
insert into public.invoice_items(invoice_id,sessions_students_id,stripe_invoice_item_id,amount_cents,
  description,is_subsidy,is_fee,line_kind,session_id,student_id)
select 'a5320000-0000-4000-8000-000000000006',id,'ii_fictional_dev532',7000,'Fictional Session',
  false,false,'session_charge','a5320000-0000-4000-8000-000000000002','10000000-0000-0000-0000-000000000010'
from keep_charge_fixture;
grant select on keep_charge_fixture to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';

insert into public.admin_agent_write_tools(tool_name,enabled)
select tool,true from unnest(array['create_admin_staff','change_admin_staff','create_admin_student','change_admin_student',
  'create_admin_parent','change_admin_parent','link_admin_parent','unlink_admin_parent',
  'create_admin_database','change_admin_database','create_admin_workbook','change_admin_workbook',
  'enrol_admin_student','unenrol_admin_student','log_admin_student_absence','log_admin_staff_absence',
  'create_admin_session','change_admin_session','add_admin_session_student','remove_admin_session_student',
  'add_admin_session_staff','remove_admin_session_staff','create_admin_class','change_admin_class',
  'add_admin_class_staff','remove_admin_class_staff']) tool
on conflict (tool_name) do update set enabled=true,updated_by=(select auth.uid());

select throws_ok($$select public.log_staff_absences('[]','00000000-0000-0000-0000-000000000002')$$,
  '42501',null,'Staff absence RPC binds the actor even when the supplied actor is a different active AdminStaff');
select throws_ok($$select pg_temp.propose('Staff absence duplicate UUID','log_admin_staff_absence',
  '00000000-0000-0000-0000-000000000010','{"operations":[
  {"original_sessions_staff_id":"A5320000-0000-4000-8000-000000000003","action":"log"},
  {"original_sessions_staff_id":"a5320000-0000-4000-8000-000000000003","action":"log"}]}')$$,
  'PT422','Select distinct Staff assignments.','the approval validates distinct Staff assignments as UUIDs');
select throws_ok($$select public.log_staff_absences('[
  {"staff_id":"00000000-0000-0000-0000-000000000010","original_sessions_staff_id":"A5320000-0000-4000-8000-000000000003","action":"swap","replacement_staff_id":"00000000-0000-0000-0000-000000000011"},
  {"staff_id":"00000000-0000-0000-0000-000000000010","original_sessions_staff_id":"a5320000-0000-4000-8000-000000000003","action":"swap","replacement_staff_id":"a5320000-0000-4000-8000-000000000001"}
  ]','00000000-0000-0000-0000-000000000001')$$,'22023','Select distinct Staff assignments.',
  'the shared Staff absence workflow enforces the same invariant before creating any replacement');

select throws_ok($$select pg_temp.propose('keep-charge','unenrol_admin_student',
  '20000000-0000-0000-0000-000000000001',jsonb_build_object('student_id','10000000-0000-0000-0000-000000000010',
    'enrolment_id','a5320000-0000-4000-8000-000000000004','effective_date',current_date+1,'reason','Fictional end'))$$,
  'PT422','An explicit keep-charge absence conflicts with this end date. Review Session Details at /sessions/a5320000-0000-4000-8000-000000000002 and the Class enrolment at /classes/20000000-0000-0000-0000-000000000001 before changing anything.',
  'an invoiced explicit keep-charge absence hands off before the enrolment change');
select is((select unenrolled_at from public.classes_students where id='a5320000-0000-4000-8000-000000000004'), null::timestamptz,
  'the enrolment still has no end');
select is((select is_credited from public.sessions_students where id=(select id from keep_charge_fixture)),false,
  'the assignment does not receive the legacy credit flag');
select is((select count(*) from public.session_billing_adjustments where sessions_students_id=(select id from keep_charge_fixture)),0::bigint,
  'no invoice adjustment is queued by the handoff');
select throws_ok(
  format('select pg_temp.propose(%L,%L,%L,%L)', 'correct recorded absence','log_admin_student_absence',
    '10000000-0000-0000-0000-000000000010',
    jsonb_build_object('notice','extended','operations',jsonb_build_array(jsonb_build_object(
      'original_sessions_students_id',(select id from keep_charge_fixture),'billing_treatment','credit')))),
  'PT422','A Student absence is recorded. The original charge was kept. Invoice status: open at /invoices/a5320000-0000-4000-8000-000000000006. Use Manage absence in Session Details at /sessions/a5320000-0000-4000-8000-000000000002 to review or correct the existing absence.',
  'a correction reports the saved absence decision, current invoice and native link');
select is((select count(*) from public.admin_agent_write_proposals where thread_id=md5('correct recorded absence')::uuid),
  0::bigint,'the correction handoff creates no proposal');
update public.sessions_students set was_trial=true where id=(select id from keep_charge_fixture);
select throws_ok($$select pg_temp.propose('keep-charge historical trial','unenrol_admin_student',
  '20000000-0000-0000-0000-000000000001',jsonb_build_object('student_id','10000000-0000-0000-0000-000000000010',
    'enrolment_id','a5320000-0000-4000-8000-000000000004','effective_date',current_date+1,'reason','Fictional end'))$$,
  'PT422',null,'an active Student with historical trial status still hands off an explicit keep-charge absence');

select ok(pg_temp.propose('staff-create','create_admin_staff',null,'{"profile":{"first_name":"Fictional","last_name":"New Staff","availability_monday":true}}') is not null,
  'prepare ordinary Staff creation');
select is((select count(*) from public.staff where last_name='New Staff'),0::bigint,'the Staff record waits for approval');
select is(pg_temp.decide('staff-create'),'applied','approve Staff creation');
select is(pg_temp.decide('staff-create'),'applied','Staff creation replay returns the original result');
select is((select count(*) from public.staff where last_name='New Staff' and role='TUTOR' and user_id is null and availability_monday),1::bigint,
  'one ordinary Staff profile was created without an account');
select throws_ok($$select pg_temp.propose('staff-privilege','create_admin_staff',null,'{"profile":{"first_name":"Fictional","last_name":"Invalid","role":"ADMINSTAFF"}}')$$,
  'PT422',null,'reject privileged role changes at the database boundary');
select ok(pg_temp.propose('staff-edit','change_admin_staff',(select id from public.staff where last_name='New Staff'),
  '{"profile":{"availability_monday":false}}') is not null,'prepare Staff availability edit');
select is(pg_temp.decide('staff-edit'),'applied','apply only the reviewed availability back to Staff');
select is((select availability_monday from public.staff where last_name='New Staff'),false,'read back the availability value');

select ok(pg_temp.propose('staff-swap','log_admin_staff_absence','00000000-0000-0000-0000-000000000010',
  jsonb_build_object('operations',jsonb_build_array(jsonb_build_object('action','swap','original_sessions_staff_id',(
    select id from public.sessions_staff where session_id='a5320000-0000-4000-8000-000000000002' and staff_id='00000000-0000-0000-0000-000000000010'),
    'replacement_staff_id','a5320000-0000-4000-8000-000000000001')))) is not null,'prepare a Staff swap');
select is(domain_review#>>'{affectedSessions,0,replacementStaffId}','a5320000-0000-4000-8000-000000000001',
  'the approval records the exact linked Staff replacement')
from public.admin_agent_write_proposals where thread_id=md5('staff-swap')::uuid;
select is(pg_temp.decide('staff-swap'),'applied','approve the Staff swap');
select is(pg_temp.decide('staff-swap'),'applied','replay the Staff swap');
select is((select count(*) from public.sessions_staff where session_id='a5320000-0000-4000-8000-000000000002'
  and staff_id='a5320000-0000-4000-8000-000000000001'),1::bigint,'one replacement is assigned after replay');

insert into public.sessions(id,type,subject_id,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000990','DRAFTING',c.subject_id,now()+interval '78 days',
  now()+interval '78 days 1 hour','ACTIVE' from public.classes c where c.id='20000000-0000-0000-0000-000000000001';
insert into public.staff(id,first_name,last_name,role,status) values
  ('a5320000-0000-4000-8000-000000000991','Fictional','Namesake Coverage','TUTOR','ACTIVE'),
  ('a5320000-0000-4000-8000-000000000992','Fictional','Namesake Coverage','TUTOR','ACTIVE');
insert into public.sessions_staff(id,session_id,staff_id,type) values
  ('a5320000-0000-4000-8000-000000000993','a5320000-0000-4000-8000-000000000990','00000000-0000-0000-0000-000000000010','MAIN_TUTOR'),
  ('a5320000-0000-4000-8000-000000000994','a5320000-0000-4000-8000-000000000990','a5320000-0000-4000-8000-000000000991','SECONDARY_TUTOR');
select ok(pg_temp.propose('staff absence with remaining coverage','log_admin_staff_absence','00000000-0000-0000-0000-000000000010',
  '{"operations":[{"action":"log","original_sessions_staff_id":"a5320000-0000-4000-8000-000000000993"}]}') is not null,
  'review the specific remaining Staff assignment');
select is((select domain_review#>>'{affectedSessions,0,remainingCoverage,0,staffId}'
  from public.admin_agent_write_proposals where thread_id=md5('staff absence with remaining coverage')::uuid),
  'a5320000-0000-4000-8000-000000000991','the remaining Staff identity is durable');
delete from public.sessions_staff where id='a5320000-0000-4000-8000-000000000994';
insert into public.sessions_staff(id,session_id,staff_id,type) values
  ('a5320000-0000-4000-8000-000000000995','a5320000-0000-4000-8000-000000000990','a5320000-0000-4000-8000-000000000992','SECONDARY_TUTOR');
select is(pg_temp.decide('staff absence with remaining coverage'),'failed','same-name, same-role coverage drift requires review');
select is((select planned_absence from public.sessions_staff where id='a5320000-0000-4000-8000-000000000993'),
  false,'stale coverage causes no Staff attendance write');

insert into public.notes_folders(id,name,parent_id,created_by) values
  (md5('dev532-files-folder-a')::uuid,'Fictional A',null,'00000000-0000-0000-0000-000000000001'),
  (md5('dev532-files-folder-b')::uuid,'Fictional B',null,'00000000-0000-0000-0000-000000000001'),
  (md5('dev532-files-folder-ax')::uuid,'Reports',md5('dev532-files-folder-a')::uuid,'00000000-0000-0000-0000-000000000001'),
  (md5('dev532-files-folder-bx')::uuid,'Reports',md5('dev532-files-folder-b')::uuid,'00000000-0000-0000-0000-000000000001');
select ok(pg_temp.propose('database folder a','create_admin_database',null,
  jsonb_build_object('name','Fictional Breadcrumb Database','folderId',md5('dev532-files-folder-ax')::uuid)) is not null,
  'prepare a Database in one of two same-named folders');
select ok(pg_temp.propose('workbook folder b','create_admin_workbook',null,
  jsonb_build_object('title','Fictional Breadcrumb Workbook','folderId',md5('dev532-files-folder-bx')::uuid)) is not null,
  'prepare a Workbook in the other same-named folder');
select is((select domain_review->>'folder' from public.admin_agent_write_proposals where thread_id=md5('database folder a')::uuid),
  'Files / Fictional A / Reports','review the first full folder breadcrumb');
select is((select domain_review->>'folder' from public.admin_agent_write_proposals where thread_id=md5('workbook folder b')::uuid),
  'Files / Fictional B / Reports','review the second full folder breadcrumb');
update public.notes_folders set parent_id=md5('dev532-files-folder-b')::uuid where id=md5('dev532-files-folder-a')::uuid;
select is(pg_temp.decide('database folder a'),'failed','moving an ancestor invalidates the pending approval');
select is((select count(*) from public.workspace_databases where name='Fictional Breadcrumb Database'),
  0::bigint,'a stale folder path creates no Database');

select ok(pg_temp.propose('database','create_admin_database',null,'{"name":"Fictional DEV-532 Database","folderId":null}') is not null,'prepare Database creation');
select is(pg_temp.decide('database'),'applied','approve a native Database');
select is(pg_temp.decide('database'),'applied','replay a native Database creation');
select is((select count(*) from public.workspace_databases where name='Fictional DEV-532 Database'),1::bigint,'read back exactly one Database');
select throws_ok($$select pg_temp.propose('database duplicate','create_admin_database',null,'{"name":"Fictional DEV-532 Database","folderId":null}')$$,
  'PT422',null,'surface a matching Database before approval');
select ok(pg_temp.propose('database field','change_admin_database',(select id from public.workspace_databases where name='Fictional DEV-532 Database'),
  '{"operation":{"type":"add-field","name":"Review Result","fieldType":"number","options":[],"expectedSchemaRevision":1}}') is not null,'prepare a typed Database field');
select is(pg_temp.decide('database field'),'applied','apply typed field through the native conditional operation');
select throws_ok($$select pg_temp.propose('duplicate Database choices','change_admin_database',
  (select id from public.workspace_databases where name='Fictional DEV-532 Database'),
  '{"operation":{"type":"insert-field","name":"Invalid Options","column":{"fieldType":"select","options":["Fictional"," Fictional "]},
    "expectedSchemaRevision":2}}')$$,'PT422','Enter up to 100 distinct choices for a select column',
  'duplicate normalised options fail native validation before proposal');
select throws_ok($$select pg_temp.propose('empty legacy Database choices','change_admin_database',
  (select id from public.workspace_databases where name='Fictional DEV-532 Database'),
  '{"operation":{"type":"add-field","name":"Invalid Empty Options","fieldType":"select","options":[],"expectedSchemaRevision":2}}')$$,
  'PT422','Choose unique options for a select field','legacy add-field validates its required options before proposal');

select throws_ok($$select pg_temp.propose('missing Database anchor','change_admin_database',
  (select id from public.workspace_databases where name='Fictional DEV-532 Database'),
  '{"operation":{"type":"insert-field","name":"Invalid Anchor","column":{"fieldType":"select","options":["Fictional"]},
    "anchor":{"fieldId":"a5320000-0000-4000-8000-000000000989","side":"after"},"expectedSchemaRevision":2}}')$$,
  'PT422','The adjacent column is unavailable','an unavailable anchor fails native validation before proposal');
select ok(pg_temp.propose('insert typed Database choices','change_admin_database',
  (select id from public.workspace_databases where name='Fictional DEV-532 Database'),
  '{"operation":{"type":"insert-field","name":"Valid Options","column":{"fieldType":"select","options":["Fictional"]},
    "expectedSchemaRevision":2}}') is not null,'ordinary typed options still get a review');
select is(pg_temp.decide('insert typed Database choices'),'applied','ordinary typed options still apply through Files');
select is((select count(*) from public.admin_agent_write_proposals
  where thread_id in (md5('duplicate Database choices')::uuid,md5('missing Database anchor')::uuid)),0::bigint,
  'native validation errors leave no approval records');

select ok(pg_temp.propose('workbook','create_admin_workbook',null,'{"title":"Fictional DEV-532 Workbook","folderId":null}') is not null,'prepare Workbook creation');
select is(pg_temp.decide('workbook'),'applied','approve a native Workbook');
select is(pg_temp.decide('workbook'),'applied','replay a native Workbook creation');
select ok(pg_temp.propose('workbook cells','change_admin_workbook',(select id from public.workspace_workbooks where title='Fictional DEV-532 Workbook'),
  jsonb_build_object('sheetId',(select public.read_workspace_workbook(id)#>>'{sheets,0,id}' from public.workspace_workbooks where title='Fictional DEV-532 Workbook'),
    'expectedGridRevision',1,'changes','[{"row":1,"column":1,"input":"=2+3","expectedVersion":0}]'::jsonb)) is not null,
  'prepare a named worksheet cell');
select is(pg_temp.decide('workbook cells'),'applied','write a formula using the ordinary cell patch');
select is((select public.read_workspace_workbook(id)#>>'{sheets,0,cells,0,input}' from public.workspace_workbooks where title='Fictional DEV-532 Workbook'),
  '=2+3','read back the reviewed formula');
reset role;
insert into workspace_database_data.records(database_id,id)
select id,'a5320000-0000-4000-8000-000000000997' from public.workspace_databases where name='Fictional DEV-532 Database';
insert into workspace_database_data.fields(database_id,id,name,type,position)
select d.id,md5('dev532-record-capacity-field-'||n)::uuid,'Fictional Capacity '||n,'text',100+n
from public.workspace_databases d cross join generate_series(1,4) n where d.name='Fictional DEV-532 Database';
insert into workspace_database_data.cells(database_id,record_id,field_id,value,revision)
select id,'a5320000-0000-4000-8000-000000000997',md5('dev532-record-capacity-field-'||n)::uuid,to_jsonb(repeat('x',7998)),1
from public.workspace_databases cross join generate_series(1,3) n where name='Fictional DEV-532 Database';
update workspace_workbook_private.sheets set row_count=300,column_count=20 where workbook_id=(
  select id from public.workspace_workbooks where title='Fictional DEV-532 Workbook');
insert into workspace_workbook_private.cells(sheet_id,row_number,column_number,input,version)
select sheet.id,n/20+1,n%20+1,'Fictional saved value',1
from workspace_workbook_private.sheets sheet join public.workspace_workbooks book on book.id=sheet.workbook_id
cross join generate_series(1,4999) n where book.title='Fictional DEV-532 Workbook';
set local role authenticated;
select throws_ok($$select pg_temp.propose('Database record capacity','change_admin_database',
  (select id from public.workspace_databases where name='Fictional DEV-532 Database'),
  jsonb_build_object('operation',jsonb_build_object('type','set-cell','recordId','a5320000-0000-4000-8000-000000000997',
    'fieldId',md5('dev532-record-capacity-field-4')::uuid,'value','x','expectedRevision',0)))$$,
  'PT422','This record contains too much text. Try a shorter value','the Agent rejects a new value beyond native record capacity');
select throws_ok($$select pg_temp.propose('Workbook cell capacity','change_admin_workbook',
  (select id from public.workspace_workbooks where title='Fictional DEV-532 Workbook'),
  jsonb_build_object('sheetId',(select public.read_workspace_workbook(id)#>>'{sheets,0,id}'
      from public.workspace_workbooks where title='Fictional DEV-532 Workbook'),
    'expectedGridRevision',(select (public.read_workspace_workbook(id)#>>'{sheets,0,gridRevision}')::integer
      from public.workspace_workbooks where title='Fictional DEV-532 Workbook'),
    'changes','[{"row":251,"column":1,"input":"Fictional new value","expectedVersion":0}]'::jsonb))$$,
  'PT422','This workbook has reached its 5,000 cell changes limit','the Agent rejects a new cell beyond the native workbook capacity');
reset role;
delete from workspace_workbook_private.cells where input='Fictional saved value' and sheet_id in (
  select sheet.id from workspace_workbook_private.sheets sheet join public.workspace_workbooks book on book.id=sheet.workbook_id
    where book.title='Fictional DEV-532 Workbook');
set local role authenticated;


select ok(pg_temp.propose('session create','create_admin_session',null,jsonb_build_object('session',jsonb_build_object(
  'type','ADMIN_MEETING','start_at',now()+interval '5 days','end_at',now()+interval '5 days 1 hour',
  'subject_id',null,'class_id',null,'billing_type',null))) is not null,'prepare a standalone Session');
select is(pg_temp.decide('session create'),'applied','apply the standalone Session');
insert into public.sessions(id,type,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000600','CHECK_IN',now()+interval '5 days',
  now()+interval '5 days 1 hour','ACTIVE');
create temporary table roster_case as select 'a5320000-0000-4000-8000-000000000600'::uuid as id;
select ok(pg_temp.propose('student create','create_admin_student',null,
  '{"profile":{"first_name":"Fictional","last_name":"New Student","year_level":10}}') is not null,'prepare a Student profile');
select is(pg_temp.decide('student create'),'applied','create the Student without an account');
select ok(st.status='TRIAL' and st.user_id is null and not exists
  (select 1 from public.classes_students enrolment where enrolment.student_id=st.id),
  'the normal Student create defaults to Trial and leaves login and enrolment separate')
from public.students st join public.admin_agent_write_proposals p on p.result_id=st.id
where p.thread_id=md5('student create')::uuid;
select is(p.domain_review->>'status','TRIAL','the operator reviewed the Trial default before the write')
from public.admin_agent_write_proposals p where p.thread_id=md5('student create')::uuid;
select throws_ok($$select pg_temp.propose('trial enrolment separate','enrol_admin_student','20000000-0000-0000-0000-000000000001',
  jsonb_build_object('student_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid),
    'effective_date',current_date+10))$$,'PT422',null,'the Trial record is ineligible until ordinary Active conversion');
-- This fixture simulates a separate operator conversion for the later enrolment and roster checks.
update public.students set status='ACTIVE' where id=(select result_id from public.admin_agent_write_proposals
  where thread_id=md5('student create')::uuid);
select ok(pg_temp.propose('parent create','create_admin_parent',null,
  '{"profile":{"first_name":"Fictional","last_name":"New Parent","email":"dev532.parent@example.test"}}') is not null,'prepare a Parent profile');
select is(pg_temp.decide('parent create'),'applied','create the Parent');

select ok(pg_temp.propose('parent link','link_admin_parent',(select result_id from public.admin_agent_write_proposals where thread_id=md5('parent create')::uuid),
  jsonb_build_object('student_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid))) is not null,
  'prepare one Parent and Student relationship');
select is(pg_temp.decide('parent link'),'applied','link the reviewed pair');
select is(pg_temp.decide('parent link'),'applied','replay the link without creating a duplicate');
select ok(pg_temp.propose('parent unlink','unlink_admin_parent',(select result_id from public.admin_agent_write_proposals where thread_id=md5('parent create')::uuid),
  jsonb_build_object('student_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid))) is not null,
  'prepare unlink for the same reviewed pair');
select is(pg_temp.decide('parent unlink'),'applied','unlink the reviewed pair');

select ok(pg_temp.propose('session add student','add_admin_session_student',(select id from roster_case),
  jsonb_build_object('person_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid))) is not null,
  'prepare a Student Session assignment');
select is(pg_temp.decide('session add student'),'applied','add the Student to one Session');
select throws_ok($$select pg_temp.propose('Class with Check-in role','add_admin_session_staff',
  'a5320000-0000-4000-8000-000000000002',
  '{"person_id":"a5320000-0000-4000-8000-000000000001","role":"CHECK_IN_RECEIVER"}')$$,
  'PT422','Choose a Staff role for this Session type in Session Details at /sessions/a5320000-0000-4000-8000-000000000002.',
  'reject a Check-in role on a regular Class Session before proposal');
select throws_ok($$select pg_temp.propose('Check-in with Class role','add_admin_session_staff',
  'a5320000-0000-4000-8000-000000000600',
  '{"person_id":"a5320000-0000-4000-8000-000000000001","role":"MAIN_TUTOR"}')$$,
  'PT422','Choose a Staff role for this Session type in Session Details at /sessions/a5320000-0000-4000-8000-000000000600.',
  'reject a regular Class role on a Check-in Session before proposal');
select ok(pg_temp.propose('session add staff','add_admin_session_staff',(select id from roster_case),
  '{"person_id":"a5320000-0000-4000-8000-000000000001","role":"CHECK_IN_HOST"}') is not null,'prepare the selected Check-in Staff role');
select is(pg_temp.decide('session add staff'),'applied','add the Staff member to one Session');
insert into public.sessions(id,type,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000952','CHECK_IN',now()+interval '43 days',
  now()+interval '43 days 1 hour','ACTIVE');
insert into public.sessions_staff(session_id,staff_id,type) values ('a5320000-0000-4000-8000-000000000952',
  'a5320000-0000-4000-8000-000000000001','CHECK_IN_RECEIVER');
select throws_ok($$select pg_temp.propose('Check-in role reclassified','change_admin_session',
  'a5320000-0000-4000-8000-000000000952','{"session":{"type":"ADMIN_MEETING"},"send_automated_texts":false}')$$,
  'PT422','The staffing roles depend on the Session type. Review them in Session Details at /sessions/a5320000-0000-4000-8000-000000000952.',
  'hold a type conversion that would silently inherit Check-in staffing roles');
select ok(pg_temp.propose('session edit','change_admin_session',(select id from roster_case),
  jsonb_build_object('send_automated_texts',false,'session',jsonb_build_object('end_at',now()+interval '5 days 2 hours'))) is not null,'prepare the selected Session time change');
select is(pg_temp.decide('session edit'),'applied','update only the reviewed Session fields');
select ok(pg_temp.propose('session roster drift','change_admin_session',(select id from roster_case),
  jsonb_build_object('send_automated_texts',true,'session',jsonb_build_object('end_at',now()+interval '5 days 3 hours'))) is not null,
  'review the Session recipients before a roster substitution');
update public.sessions_students set student_id='10000000-0000-0000-0000-000000000002'
  where session_id=(select id from roster_case);
select is(pg_temp.decide('session roster drift'),'failed','a same-count Session roster change invalidates approval');
update public.sessions_students set student_id=(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid)
  where session_id=(select id from roster_case);
select ok(pg_temp.propose('session remove staff','remove_admin_session_staff',(select id from roster_case),
  '{"person_id":"a5320000-0000-4000-8000-000000000001"}') is not null,'prepare removal of an ordinary Staff assignment');
select is(pg_temp.decide('session remove staff'),'applied','remove the unprotected Staff assignment');
select ok(pg_temp.propose('session remove student','remove_admin_session_student',(select id from roster_case),
  jsonb_build_object('person_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid))) is not null,
  'prepare removal of an ordinary Student assignment');
select is(pg_temp.decide('session remove student'),'applied','remove the unprotected Student assignment');

select ok(pg_temp.propose('normal class','create_admin_class',null,jsonb_build_object('schedule',jsonb_build_object(
  'class_id','a5320000-0000-4000-8000-000000000020','session_type','CLASS',
  'subject_id',(select subject_id from public.classes where id='20000000-0000-0000-0000-000000000001'),
  'billing_type','CLASS','cohort_label','Fictional DEV-532','status','ACTIVE',
  'schedule_type','RECURRING','start_date',current_date+10,'end_date',current_date+31,
  'effective_from',current_date+10,'timezone','Australia/Adelaide','frequency_weeks',1,'anchor_date',current_date+10,
  'recurring_rows','[{"id":"a5320000-0000-4000-8000-000000000021","day_of_week":2,"start_time":"09:00","end_time":"10:00","room":"Fictional","position":0}]'::jsonb
))) is not null,'prepare the Class and its generated Sessions');
select is(pg_temp.decide('normal class'),'applied','apply the normal Class schedule against its reviewed plan');
select ok((select count(*) from public.sessions where class_id='a5320000-0000-4000-8000-000000000020') > 0,'read back materialized Class Sessions');
select throws_ok($$select pg_temp.propose('future class assign','add_admin_class_staff','a5320000-0000-4000-8000-000000000020',
  jsonb_build_object('staff_id','a5320000-0000-4000-8000-000000000001','effective_date',current_date+10))$$,
  'PT422','Use Class staffing at /classes/a5320000-0000-4000-8000-000000000020 to review this future assignment and its Tutor access.',
  'future new staffing hands off before creating a Class, Subject or Session assignment');
select is((select count(*) from public.classes_staff where class_id='a5320000-0000-4000-8000-000000000020'
  and staff_id='a5320000-0000-4000-8000-000000000001'),0::bigint,'the authorization handoff made no staffing write');
select ok(pg_temp.propose('class assign','add_admin_class_staff','a5320000-0000-4000-8000-000000000020',
  jsonb_build_object('staff_id','a5320000-0000-4000-8000-000000000001','effective_date',(now() at time zone 'Australia/Adelaide')::date)) is not null,
  'review a currently effective Class assignment across the future Sessions');
select is(pg_temp.decide('class assign'),'applied','apply normal Class staffing propagation');
select throws_ok($$insert into public.classes_staff(id,class_id,staff_id,assigned_at,assigned_by)
  values ('a5320000-0000-4000-8000-000000000107','a5320000-0000-4000-8000-000000000020',
    'a5320000-0000-4000-8000-000000000001',now(),'00000000-0000-0000-0000-000000000001')$$,
  '23505','This Class already has overlapping Staff coverage.',
  'the ordinary low-level insert shares the transactional admission check after Agent approval');


select ok(pg_temp.propose('fresh enrolment','enrol_admin_student','a5320000-0000-4000-8000-000000000020',
  jsonb_build_object('student_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid),
    'effective_date',(select (min(start_at) at time zone 'Australia/Adelaide')::date from public.sessions
      where class_id='a5320000-0000-4000-8000-000000000020' and status='ACTIVE'))) is not null,'prepare one Class enrolment');
select is(pg_temp.decide('fresh enrolment'),'applied','apply date-bound Class enrolment');
select is(pg_temp.decide('fresh enrolment'),'applied','Class enrolment replay remains idempotent');
select ok(pg_temp.propose('student absence','log_admin_student_absence',
  (select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid),
  jsonb_build_object('notice','extended','reasonCategory','extended_absence','operations',jsonb_build_array(
    jsonb_build_object('original_sessions_students_id',(
      select ss.id from public.sessions_students ss join public.sessions s on s.id=ss.session_id
      where s.class_id='a5320000-0000-4000-8000-000000000020'
      and ss.student_id=(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid)
      order by s.start_at limit 1),'billing_treatment','credit','target_session_id',null)
  ))) is not null,'prepare DEV-248 unbilled credit');
select ok(jsonb_typeof(p.domain_review#>'{affectedSessions,0,originalBilling,waivedPriceBasis}')='object',
  'the unbilled absence preview estimates the waived obligation separately from invoice adjustments')
from public.admin_agent_write_proposals p where p.thread_id=md5('student absence')::uuid;
select is(pg_temp.decide('student absence'),'applied','apply DEV-248 planned absence and reviewed billing treatment');
select is(pg_temp.decide('student absence'),'applied','replay student absence without a new event');
select ok(pg_temp.propose('enrolment end','unenrol_admin_student','a5320000-0000-4000-8000-000000000020',
  jsonb_build_object('student_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid),
    'enrolment_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('fresh enrolment')::uuid),
    'effective_date',(select (enrolled_at at time zone 'Australia/Adelaide')::date+1
      from public.classes_students where id=(select result_id from public.admin_agent_write_proposals
      where thread_id=md5('fresh enrolment')::uuid)),'reason','Fictional schedule change')) is not null,'prepare enrolment end where explicit credit is compatible');
select ok(jsonb_array_length(p.domain_review->'affectedSessions')>0 and not exists (
  select 1 from jsonb_array_elements(p.domain_review->'affectedSessions') booking where booking->>'bookingAction' is null
),'review identifies what happens to every booking')
from public.admin_agent_write_proposals p where p.thread_id=md5('enrolment end')::uuid;
select ok(exists (
  select 1 from jsonb_array_elements(p.domain_review->'affectedSessions') booking
  where booking->>'bookingAction'='Delete this Session assignment'
    and jsonb_typeof(booking#>'{billing,removedPriceBasis}')='object'
),'the Class end separately estimates the unbilled bookings that will disappear')
from public.admin_agent_write_proposals p where p.thread_id=md5('enrolment end')::uuid;
select is(pg_temp.decide('enrolment end'),'applied','apply ordinary class end and preserve absence history');
select ok(not exists (
  select 1 from jsonb_array_elements(p.domain_review->'affectedSessions') booking
  where (booking->>'bookingAction'='Delete this Session assignment') =
    exists(select 1 from public.sessions_students where id=(booking->>'assignment')::uuid)
),'each reviewed delete or preserve decision matches native readback')
from public.admin_agent_write_proposals p where p.thread_id=md5('enrolment end')::uuid;

select is(pg_temp.decide('enrolment end'),'applied','replay the Class end with the same result');
select is((select count(*) from public.notes where target_id=(select result_id from public.admin_agent_write_proposals
  where thread_id=md5('fresh enrolment')::uuid)),1::bigint,'replay does not duplicate the enrolment reason');

select ok(pg_temp.propose('staff denied','create_admin_staff',null,'{"profile":{"first_name":"Fictional","last_name":"Declined"}}') is not null,
  'prepare a proposal for explicit denial');
select is(pg_temp.decide('staff denied',false),'declined','decline a proposed Staff write');
select is(pg_temp.decide('staff denied'),'declined','later approval cannot revive a declined proposal');
select is((select count(*) from public.staff where last_name='Declined'),0::bigint,'declining leaves business data unchanged');

select ok(pg_temp.propose('stale staff availability','change_admin_staff',(select id from public.staff where last_name='New Staff'),
  '{"profile":{"availability_monday":true}}') is not null,'prepare a Staff change before another operator edits it');
update public.staff set availability_monday = null where last_name='New Staff';
select is(pg_temp.decide('stale staff availability'),'failed','a change in the exact reviewed value rejects approval');
select is((select availability_monday from public.staff where last_name='New Staff'),null::boolean,'the concurrent value remains intact');

insert into public.parents(id,first_name,last_name,email,phone) values
  (md5('dev532-ambiguous-parent-phone')::uuid,'Fictional','Ambiguous Parent','dev532.ambiguous.phone@example.test','+61491570280'),
  (md5('dev532-ambiguous-parent-email')::uuid,'Fictional','Ambiguous Parent','dev532.ambiguous.email@example.test','+61491570281');
select throws_ok($$select pg_temp.propose('ambiguous parent name','create_admin_parent',null,
  '{"profile":{"first_name":"Fictional","last_name":"Ambiguous Parent"}}')$$,'PT422',
  'Several profiles match the supplied details. Ask which existing record the operator means.',
  'same-name Parent matches require disambiguation rather than picking the first row');
select throws_ok($$select pg_temp.propose('conflicting parent identifiers','create_admin_parent',null,
  '{"profile":{"first_name":"Fictional","last_name":"Ambiguous Parent","email":"dev532.ambiguous.email@example.test","phone":"+61491570280"}}')$$,'PT422',
  'Several profiles match the supplied details. Ask which existing record the operator means.',
  'exact email and phone that identify different profiles require disambiguation');
select throws_ok($$select pg_temp.propose('one exact parent identifier','create_admin_parent',null,
  '{"profile":{"first_name":"Fictional","last_name":"Ambiguous Parent","email":"dev532.ambiguous.email@example.test"}}')$$,'PT422',
  format('A matching profile already exists. Review /parents/%s before making this change.',md5('dev532-ambiguous-parent-email')::uuid),
  'one exact email outranks other same-name profiles');

select throws_ok($$select pg_temp.propose('duplicate student','create_admin_student',null,
  '{"profile":{"first_name":"Fictional","last_name":"New Student"}}')$$,'PT422',null,'duplicate Student requires record resolution');
select throws_ok($$select pg_temp.propose('linked identity','change_admin_student','10000000-0000-0000-0000-000000000001',
  '{"profile":{"email":"different@example.test"}}')$$,'PT422',
  'Review the Student name or email in Student Billing at /students/10000000-0000-0000-0000-000000000001?tab=billing. The email also affects the linked sign-in. Review the AdminWeb identity flow at /students/10000000-0000-0000-0000-000000000001.',
  'a linked Student email is held and identifies both Student Billing and the sign-in flow');
select throws_ok($$select pg_temp.propose('duplicate parent','create_admin_parent',null,
  '{"profile":{"first_name":"Fictional","last_name":"New Parent","email":"dev532.parent@example.test"}}')$$,
  'PT422',null,'duplicate Parent requires record resolution');
select ok(pg_temp.propose('update student','change_admin_student',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid),
  '{"profile":{"school":"Fictional School"}}') is not null,'prepare one ordinary Student profile field');
select is(pg_temp.decide('update student'),'applied','update Student profile using existing record constraints');
select is((select year_level from public.students where last_name='New Student'),10,'the omitted Student profile field is preserved');
select ok(pg_temp.propose('update parent','change_admin_parent',(select result_id from public.admin_agent_write_proposals where thread_id=md5('parent create')::uuid),
  '{"profile":{"email":"dev532.parent.changed@example.test"}}') is not null,'prepare the Parent email change');
select is(pg_temp.decide('update parent'),'applied','update the reviewed Parent email');
select is((select email from public.parents where last_name='New Parent'),'dev532.parent.changed@example.test','read back Parent contact change');
select ok(pg_temp.propose('clear parent email','change_admin_parent',
  (select result_id from public.admin_agent_write_proposals where thread_id=md5('parent create')::uuid),
  '{"profile":{"email":null}}') is not null,'prepare an explicit Parent email clear');
select is(p.domain_review#>'{profile,email}','null'::jsonb,'the review preserves the exact explicit clear and distinguishes omission')
from public.admin_agent_write_proposals p where p.thread_id=md5('clear parent email')::uuid;
select is(pg_temp.decide('clear parent email',false),'declined','discard the review fixture without clearing the Parent email');

select throws_ok($$select pg_temp.propose('withdrawn enrolment','unenrol_admin_student','a5320000-0000-4000-8000-000000000020',
  jsonb_build_object('student_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid),
    'enrolment_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('fresh enrolment')::uuid),
    'effective_date',current_date+15,'reason','Attempt to correct'))$$,
  'PT422',null,'approved enrolment corrections go to the existing workflow');
select throws_ok($$select pg_temp.propose('existing staff swap','log_admin_staff_absence','00000000-0000-0000-0000-000000000010',
  jsonb_build_object('operations',jsonb_build_array(jsonb_build_object('action','log','original_sessions_staff_id',(
    select id from public.sessions_staff where session_id='a5320000-0000-4000-8000-000000000002' and staff_id='00000000-0000-0000-0000-000000000010')))))$$,
  'PT422',null,'existing Staff absence or swap is routed to Session Details');

select ok(pg_temp.propose('class update','change_admin_class','a5320000-0000-4000-8000-000000000020',(
  select jsonb_set(properties,'{schedule,cohort_label}','"Fictional revised class"') from public.admin_agent_write_proposals
  where thread_id=md5('normal class')::uuid
)) is not null,'prepare a normal Class update using the shared schedule preview');
select is(pg_temp.decide('class update'),'applied','apply the exact reviewed Class schedule');
select is(domain_result->>'billing','Saved. The reviewed Class timetable billing effects were applied. Zero invoice adjustments.',
  'the saved Class timetable receipt records the actual zero-adjustment result')
from public.admin_agent_write_proposals where thread_id=md5('class update')::uuid;
select is((select cohort_label from public.classes where id='a5320000-0000-4000-8000-000000000020'),
  'Fictional revised class','read back reviewed Class field');
select ok(pg_temp.propose('class roster drift','change_admin_class','a5320000-0000-4000-8000-000000000020',(
  select properties from public.admin_agent_write_proposals where thread_id=md5('class update')::uuid
)) is not null,'prepare an update before a single Class Staff assignment changes');
update public.classes_staff set staff_id='00000000-0000-0000-0000-000000000011'
  where class_id='a5320000-0000-4000-8000-000000000020' and staff_id='a5320000-0000-4000-8000-000000000001';
select is(pg_temp.decide('class roster drift'),'failed','replacing a person without changing the Class roster count invalidates approval');
update public.classes_staff set staff_id='a5320000-0000-4000-8000-000000000001'
  where class_id='a5320000-0000-4000-8000-000000000020' and staff_id='00000000-0000-0000-0000-000000000011';
insert into public.staff(id,first_name,last_name,role,status) values
  ('a5320000-0000-4000-8000-000000000077','Fictional','Future Staff Assignment','TUTOR','ACTIVE');
insert into public.sessions(id,type,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000078','ADMIN_MEETING',start_at,end_at,'ACTIVE'
from public.sessions where class_id='a5320000-0000-4000-8000-000000000020' order by start_at limit 1;
insert into public.sessions_staff(session_id,staff_id,type) values
  ('a5320000-0000-4000-8000-000000000078','a5320000-0000-4000-8000-000000000077','MAIN_TUTOR');
insert into public.classes_staff(id,class_id,staff_id,assigned_at,assigned_by)
select 'a5320000-0000-4000-8000-000000000079','a5320000-0000-4000-8000-000000000020',
  'a5320000-0000-4000-8000-000000000077',start_at+interval '1 day','00000000-0000-0000-0000-000000000001'
from public.sessions where id='a5320000-0000-4000-8000-000000000078';
select ok(pg_temp.propose('staff conflict before start','change_admin_class','a5320000-0000-4000-8000-000000000020',(
  select properties from public.admin_agent_write_proposals where thread_id=md5('class update')::uuid
)) is not null,'a peer Session before the Class Staff start does not conflict with the timetable');
select is(pg_temp.decide('staff conflict before start'),'applied','apply the timetable using the effective coverage interval');
select is(p.domain_result#>'{operationalResult,conflicts}','[]'::jsonb,
  'the resulting schedule receipt reflects the effective conflict review')
from public.admin_agent_write_proposals p where p.thread_id=md5('staff conflict before start')::uuid;
update public.classes_staff set assigned_at=assigned_at-interval '2 days'
where id='a5320000-0000-4000-8000-000000000079';
select throws_ok($$select pg_temp.propose('staff conflict after start','change_admin_class','a5320000-0000-4000-8000-000000000020',(
  select properties from public.admin_agent_write_proposals where thread_id=md5('class update')::uuid
))$$,'PT422',null,'the same overlapping Session conflicts once the Class Staff assignment is effective');
delete from public.classes_staff where id='a5320000-0000-4000-8000-000000000079';

select ok(pg_temp.propose('custom schedule','create_admin_class',null,jsonb_build_object('schedule',jsonb_build_object(
  'class_id','a5320000-0000-4000-8000-000000000054','session_type','CLASS',
  'subject_id',(select subject_id from public.classes where id='20000000-0000-0000-0000-000000000001'),
  'billing_type','CLASS','cohort_label','Fictional Custom Class','status','ACTIVE',
  'schedule_type','CUSTOM','start_date',current_date+10,'end_date',current_date+31,
  'effective_from',current_date+10,'timezone','Australia/Adelaide',
  'custom_sessions',jsonb_build_array(jsonb_build_object('id','a5320000-0000-4000-8000-000000000055',
    'date',current_date+12,'start_time','17:00','end_time','18:00','room','Fictional'))
))) is not null,'review a Class using the ordinary custom schedule workflow');
select is(pg_temp.decide('custom schedule'),'applied','create the reviewed custom Class schedule');
select is((select count(*) from public.sessions where class_id='a5320000-0000-4000-8000-000000000054'
  and schedule_origin='CUSTOM'),1::bigint,'the custom Class has the intended occurrence');
insert into public.classes_students(id,class_id,student_id,enrolled_at,enrolled_by)
values ('a5320000-0000-4000-8000-000000000056','a5320000-0000-4000-8000-000000000054','10000000-0000-0000-0000-000000000002',
  now()-interval '2 days','00000000-0000-0000-0000-000000000001');
select throws_ok($$select pg_temp.propose('class move billing day','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule,custom_sessions,0,date}',to_jsonb(current_date+13))
  from public.admin_agent_write_proposals where thread_id=md5('custom schedule')::uuid
))$$,'PT422','This timetable change can affect the charge or billing day for a booked Session. Review it at /classes/a5320000-0000-4000-8000-000000000054.',
  'a new Class occurrence cannot move the booking to another Adelaide billing day');
select ok(pg_temp.propose('class move same charge','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(jsonb_set(properties,'{schedule,custom_sessions,0,start_time}','"17:15"'),
    '{schedule,custom_sessions,0,end_time}','"18:15"')
  from public.admin_agent_write_proposals where thread_id=md5('custom schedule')::uuid
)) is not null,'a Class timetable can replace a slot at the same day and price');
select is(pg_temp.decide('class move same charge'),'applied','apply the same-day replacement through the native timetable');
select ok(pg_temp.propose('restore same charge class slot','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select properties from public.admin_agent_write_proposals where thread_id=md5('custom schedule')::uuid
)) is not null,'moving back restores the tombstoned Session and counts its existing Student assignment');
select is(pg_temp.decide('restore same charge class slot'),'applied','the same-day restore retains one chargeable booking');
insert into public.billing_pricing_overrides(subject_id,billing_type,hourly_rate_cents,currency,effective_from)
select subject_id,'DRAFTING',12345,'AUD',now()-interval '1 day'
from public.classes where id='a5320000-0000-4000-8000-000000000054'
on conflict (subject_id,billing_type) do update set hourly_rate_cents=excluded.hourly_rate_cents,
  currency=excluded.currency,effective_from=excluded.effective_from,effective_until=null;
select throws_ok($$select pg_temp.propose('class deactivate and reprice','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(jsonb_set(properties,'{schedule,status}','"INACTIVE"'),'{schedule,billing_type}','"DRAFTING"')
  from public.admin_agent_write_proposals where thread_id=md5('custom schedule')::uuid
))$$,'PT422',null,'a combined edit cannot reprice a retained booking while deactivating its Class');

insert into public.sessions_staff(id,session_id,staff_id,type) select 'a5320000-0000-4000-8000-000000000080',s.id,
  'a5320000-0000-4000-8000-000000000077','MAIN_TUTOR'
from public.sessions s where s.class_id='a5320000-0000-4000-8000-000000000054' and s.status='ACTIVE';
update public.sessions set start_at=start_at+interval '3 hours',end_at=end_at+interval '3 hours',is_schedule_exception=true
where class_id='a5320000-0000-4000-8000-000000000054' and status='ACTIVE';
insert into public.sessions(id,type,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000081','ADMIN_MEETING',s.start_at,s.end_at,'ACTIVE'
from public.sessions s where s.class_id='a5320000-0000-4000-8000-000000000054' and s.status='ACTIVE';
insert into public.sessions_staff(id,session_id,staff_id,type) values
  ('a5320000-0000-4000-8000-000000000082','a5320000-0000-4000-8000-000000000081',
    'a5320000-0000-4000-8000-000000000077','MAIN_TUTOR');
select throws_ok($$select pg_temp.propose('moved exception overlaps','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select properties from public.admin_agent_write_proposals where thread_id=md5('custom schedule')::uuid
))$$,'PT422',null,'the persisted exception time is used to detect a conflict for occurrence-only Staff');
delete from public.sessions_staff where id='a5320000-0000-4000-8000-000000000082';
select throws_ok($$select pg_temp.propose('duplicate moved exception','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule,custom_sessions}', (properties#>'{schedule,custom_sessions}') ||
    jsonb_build_array(jsonb_build_object('date',current_date+12,'start_time','20:00','end_time','21:00')))
  from public.admin_agent_write_proposals where thread_id=md5('custom schedule')::uuid
))$$,'PT422','More than one timetable slot matches the same Session. Review the schedule at /classes/a5320000-0000-4000-8000-000000000054.',
  'one retained Session cannot be resolved from both the original and actual timetable slot');
select throws_ok($$select pg_temp.propose('same Class exception overlap','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule,custom_sessions}', (properties#>'{schedule,custom_sessions}') ||
    jsonb_build_array(jsonb_build_object('date',current_date+12,'start_time','19:45','end_time','20:15')))
  from public.admin_agent_write_proposals where thread_id=md5('custom schedule')::uuid
))$$,'PT422','Actual Sessions in this Class overlap. Review the timetable at /classes/a5320000-0000-4000-8000-000000000054.',
  'actual same-Class intervals cannot overlap even without depending on a matched room or person');
select throws_ok($$select pg_temp.propose('same Class exception room','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule,custom_sessions}', (properties#>'{schedule,custom_sessions}') ||
    jsonb_build_array(jsonb_build_object('date',current_date+12,'start_time','19:45','end_time','20:15','room','Fictional')))
  from public.admin_agent_write_proposals where thread_id=md5('custom schedule')::uuid
))$$,'PT422','A room overlaps another Session. Review the timetable at /classes/a5320000-0000-4000-8000-000000000054.',
  'the room check uses the actual retained exception room and times');
select ok(pg_temp.propose('moved exception coverage','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select properties from public.admin_agent_write_proposals where thread_id=md5('custom schedule')::uuid
)) is not null,'review the manually staffed exception at its actual time');
select ok(jsonb_array_length(p.domain_review->'existingCalendarCancellations')=1
  and p.domain_review#>>'{existingCalendarCancellations,0,previousCalendarCancellationUntil}' is not null,
  'the preview binds the unmatched inactive Session and existing calendar cancellation interval')
from public.admin_agent_write_proposals p where p.thread_id=md5('moved exception coverage')::uuid;
select is(p.domain_review#>>'{scheduledRoster,0,currentStaffAssignments,0,staff}','a5320000-0000-4000-8000-000000000077',
  'the review shows Staff attached directly to the occurrence')
from public.admin_agent_write_proposals p where p.thread_id=md5('moved exception coverage')::uuid;
select is((p.domain_review#>>'{scheduledRoster,0,actual_start_at}')::timestamptz -
  (p.domain_review#>>'{scheduledRoster,0,scheduled_start_at}')::timestamptz,interval '3 hours',
  'review gives the actual moved Session time alongside its original slot')
from public.admin_agent_write_proposals p where p.thread_id=md5('moved exception coverage')::uuid;
update public.sessions_staff set type='SECONDARY_TUTOR' where id='a5320000-0000-4000-8000-000000000080';
select is(pg_temp.decide('moved exception coverage'),'failed','changing the occurrence-only Staff role invalidates approval');
insert into public.students_billing(student_id,stripe_customer_id)
values ('10000000-0000-0000-0000-000000000002','cus_dev532_class_late_fictional')
on conflict(student_id) do nothing;
select pg_temp.use_fictional_default_card('10000000-0000-0000-0000-000000000002');
select ok(pg_temp.propose('class late charge','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_build_object('schedule', (properties->'schedule') || jsonb_build_object(
    'start_date',(now() at time zone 'Australia/Adelaide')::date,'effective_from',(now() at time zone 'Australia/Adelaide')::date,
    'custom_sessions',(properties#>'{schedule,custom_sessions}') || jsonb_build_array(
      jsonb_build_object('date',(now() at time zone 'Australia/Adelaide')::date,
        'start_time','00:00','end_time','01:00','room','Fictional'))
  )) from public.admin_agent_write_proposals where thread_id=md5('custom schedule')::uuid
)) is not null,'review an earlier-today Class occurrence for an enrolled Student');
select is(p.domain_review#>>'{scheduledRoster,0,studentAssignments,0,queueLateCharge}','true',
  'the timetable review discloses the immediate late-enrolment charge')
from public.admin_agent_write_proposals p where p.thread_id=md5('class late charge')::uuid;
select is(pg_temp.decide('class late charge'),'applied','ordinary timetable apply creates the reviewed occurrence');
select is(jsonb_array_length(p.domain_result->'billingAdjustmentIds'),1,
  'the timetable receipt tracks the durable charge')
from public.admin_agent_write_proposals p where p.thread_id=md5('class late charge')::uuid;
create temporary table timetable_reviewed_charge as
select a.id,ss.student_id,ss.session_id
from public.admin_agent_write_proposals p
join public.session_billing_adjustments a on p.domain_result->'billingAdjustmentIds' ? a.id::text
join public.sessions_students ss on ss.id=a.sessions_students_id
where p.thread_id=md5('class late charge')::uuid;
grant select on timetable_reviewed_charge to service_role;
select is(a.admin_agent_billing_review#>>'{price,session,id}',reviewed.session_id::text,
  'the newly materialized timetable charge binds its actual Session')
from timetable_reviewed_charge reviewed join public.session_billing_adjustments a using(id);
savepoint inherited_timetable_subject;
reset role;
update public.sessions set subject_id=null where id=(select session_id from timetable_reviewed_charge);
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is((select count(*) from public.claim_session_billing_adjustments_by_ids(
  array(select id from timetable_reviewed_charge),1)),1::bigint,'claim reviewed billing with a legacy Class-inherited Subject');
select is(public.get_admin_agent_billing_dispatch((select id from timetable_reviewed_charge))#>>'{session,subject_id}',
  (select subject_id::text from public.classes where id='a5320000-0000-4000-8000-000000000054'),
  'the dispatch worker receives the same Class-inherited Subject used in the review');
rollback to inherited_timetable_subject;
savepoint timetable_dispatch_case;
reset role;
update public.students set email='dev532.changed.timetable.route@example.test'
where id=(select student_id from timetable_reviewed_charge);
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is((select count(*) from public.claim_session_billing_adjustments_by_ids(
  array(select id from timetable_reviewed_charge),1)),1::bigint,'claim the actual materialized charge');
select throws_ok($$select public.get_admin_agent_billing_dispatch((select id from timetable_reviewed_charge))$$,
  'PT409','Payment or invoice recipients changed after approval. Review the adjustment before retrying.',
  'a recipient change after timetable approval holds the newly materialized charge');
rollback to timetable_dispatch_case;
select throws_ok($$select pg_temp.propose('omitted schedule timezone','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule}',(properties->'schedule')-'timezone') from public.admin_agent_write_proposals
  where thread_id=md5('class late charge')::uuid
))$$,'PT422','Enter the Class type, status, effective date and timezone explicitly.',
  'a raw RPC caller cannot use native defaults to omit a booked financial review');
select throws_ok($$select pg_temp.propose('null schedule status','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule,status}','null') from public.admin_agent_write_proposals where thread_id=md5('class late charge')::uuid
))$$,'PT422',null,'the RPC requires an explicit status for an exact timetable review');
select throws_ok($$select pg_temp.propose('missing later timetable time','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule,custom_sessions,1}',(properties#>'{schedule,custom_sessions,1}')-'end_time')
  from public.admin_agent_write_proposals where thread_id=md5('class late charge')::uuid
))$$,'PT422','Each timetable slot needs its required weekday or date and valid start and end times.',
  'a raw proposal cannot materialize a later custom occurrence without its end time');
select throws_ok($$select pg_temp.propose('recurring weekday missing','change_admin_class','a5320000-0000-4000-8000-000000000020',(
  select jsonb_set(properties,'{schedule,recurring_rows,0}',(properties#>'{schedule,recurring_rows,0}')-'day_of_week')
  from public.admin_agent_write_proposals where thread_id=md5('normal class')::uuid
))$$,'PT422',null,'a raw recurring proposal cannot omit the weekday');
select throws_ok($$select pg_temp.propose('blank schedule status','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule,status}','""') from public.admin_agent_write_proposals
  where thread_id=md5('class late charge')::uuid
))$$,'PT422','Enter the Class type, status, effective date and timezone explicitly.',
  'blank status cannot activate materialized Sessions that the approval reviewed as inactive');
select is((select count(*) from pg_locks where pid=pg_backend_pid() and mode='ShareLock' and granted
  and relation in ('public.billing_pricing'::regclass,'public.billing_pricing_overrides'::regclass,'public.student_subsidies'::regclass)),
  3::bigint,'approval freezes all rate sources even when the matching rate did not exist at proposal');
select throws_ok($$select pg_temp.propose('class booked price hold','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule,billing_type}','"DRAFTING"') from public.admin_agent_write_proposals
  where thread_id=md5('class late charge')::uuid
))$$,'PT422',null,'the timetable uses AdminWeb review for a price-changing edit to an existing billable booking');
select throws_ok($$select pg_temp.propose('class financial handoff','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule,status}','"INACTIVE"') from public.admin_agent_write_proposals
  where thread_id=md5('class late charge')::uuid
))$$,'PT422',null,'financial reconciliation is required before changing a booked occurrence with a queued charge');
reset role;
update public.session_billing_adjustments set status='superseded' where id in (
  select value::uuid from public.admin_agent_write_proposals p
  cross join lateral jsonb_array_elements_text(p.domain_result->'billingAdjustmentIds')
  where p.thread_id=md5('class late charge')::uuid
);
-- The earlier-today fixture is still a completed occurrence. Test the
-- history handoff, then move the synthetic time forward for future-billing tests.
set local role authenticated;
select throws_ok($$select pg_temp.propose('cancel completed timetable Session','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select properties #- '{schedule,custom_sessions,1}' from public.admin_agent_write_proposals
  where thread_id=md5('class late charge')::uuid
))$$,'PT422',null,'the timetable cannot cancel the completed earlier-today occurrence');
select throws_ok($$select pg_temp.propose('overwrite completed timetable Session','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule,custom_sessions,1,room}','"Different room"')
  from public.admin_agent_write_proposals where thread_id=md5('class late charge')::uuid
))$$,'PT422',null,'the timetable cannot overwrite the completed Session room');
create temporary table elapsed_class_provenance as
select id,schedule_revision_id,schedule_origin from public.sessions
where class_id='a5320000-0000-4000-8000-000000000054' and start_at<now() and status='ACTIVE';
select ok(pg_temp.propose('Class label with elapsed history','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule,cohort_label}','"Fictional label with existing history"')
  from public.admin_agent_write_proposals where thread_id=md5('class late charge')::uuid
)) is not null,'review an unrelated Class label with completed Sessions');
select is(pg_temp.decide('Class label with elapsed history'),'applied','a Class update can preserve the completed Session provenance');
select is((select s.schedule_revision_id from public.sessions s join elapsed_class_provenance p using (id)),
  (select schedule_revision_id from elapsed_class_provenance),'the completed Session keeps its original revision');
select is((select s.schedule_origin from public.sessions s join elapsed_class_provenance p using (id)),
  (select schedule_origin from elapsed_class_provenance),'the completed Session keeps its original origin');

-- The existing elapsed occurrence must not gain assignments even when
-- its reviewed room and status would remain the same.
insert into public.classes_staff(id,class_id,staff_id,assigned_at,assigned_by)
values ('a5320000-0000-4000-8000-000000000108','a5320000-0000-4000-8000-000000000054',
  '00000000-0000-0000-0000-000000000011',now()-interval '2 days','00000000-0000-0000-0000-000000000001');
delete from public.sessions_staff a using public.sessions s
where s.id=a.session_id and s.class_id='a5320000-0000-4000-8000-000000000054' and s.start_at<now()
  and a.staff_id='00000000-0000-0000-0000-000000000011';
select throws_ok($$select pg_temp.propose('protected historical roster','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select properties from public.admin_agent_write_proposals where thread_id=md5('class late charge')::uuid
))$$,'PT422',null,'the timetable hands off new roster assignments on an elapsed Session');
select is((select count(*) from public.sessions_staff a join public.sessions s on s.id=a.session_id
  where s.class_id='a5320000-0000-4000-8000-000000000054' and s.start_at<now()
    and a.staff_id='00000000-0000-0000-0000-000000000011'),0::bigint,
  'the elapsed Session gains no Staff roster row');
reset role;
create temporary table class_future_billing_fixture as
select id from public.sessions where class_id='a5320000-0000-4000-8000-000000000054'
  and start_at < now() and status='ACTIVE';
grant select on class_future_billing_fixture to authenticated;
select set_config('app.class_schedule_apply','true',true);
update public.sessions set start_at=start_at+interval '3 days',end_at=end_at+interval '3 days',
  original_start_at=original_start_at+interval '3 days',original_end_at=original_end_at+interval '3 days'
where id in (select id from class_future_billing_fixture);
select set_config('app.class_schedule_apply','',true);
create function pg_temp.future_class_schedule() returns jsonb language sql as $$
  select jsonb_set(properties,'{schedule,custom_sessions,1,date}',
    to_jsonb((select (s.start_at at time zone 'Australia/Adelaide')::date from public.sessions s
      where s.id in (select id from class_future_billing_fixture))))
  from public.admin_agent_write_proposals where thread_id=md5('class late charge')::uuid;
$$;
insert into public.invoices(id,student_id,stripe_invoice_id,invoice_date,amount_due_cents,amount_paid_cents,currency,status)
values ('a5320000-0000-4000-8000-000000000058','10000000-0000-0000-0000-000000000002',
  'in_dev532_class_hold',current_date,7000,0,'AUD','open');
insert into public.invoice_items(invoice_id,sessions_students_id,stripe_invoice_item_id,amount_cents,
  description,is_subsidy,is_fee,line_kind,session_id,student_id)
select 'a5320000-0000-4000-8000-000000000058',a.id,'ii_dev532_class_hold',7000,'Fictional booked Class',false,false,
  'session_charge',s.id,a.student_id from public.sessions_students a join public.sessions s on s.id=a.session_id
where s.id in (select id from class_future_billing_fixture) and a.student_id='10000000-0000-0000-0000-000000000002';
set local role authenticated;
select throws_ok($$select pg_temp.propose('class invoice handoff','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(pg_temp.future_class_schedule(),'{schedule,status}','"INACTIVE"')
))$$,'PT422',null,'a booked occurrence with an open invoice requires manual review before changing status');
reset role;
update public.invoices set deleted_at=now() where id='a5320000-0000-4000-8000-000000000058';
-- Remove the fictional line for the separate unbilled future mutation fixture.
delete from public.invoice_items where invoice_id='a5320000-0000-4000-8000-000000000058';
set local role authenticated;
select ok(pg_temp.propose('class deactivate','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(pg_temp.future_class_schedule(),'{schedule,status}','"INACTIVE"')
)) is not null,'review a timetable change that deactivates a booked Session');
select is(p.domain_review#>>'{retainedBilling,0,updatedEligibility}','false','show that the booked Session will become ineligible')
from public.admin_agent_write_proposals p where p.thread_id=md5('class deactivate')::uuid;
select is(pg_temp.decide('class deactivate'),'applied','save the status change while preserving the booking');
select ok(pg_temp.propose('class reactivate','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select pg_temp.future_class_schedule()
)) is not null,'review reactivation of an occurrence with an existing booking');
select is(p.domain_review#>>'{retainedBilling,0,updatedEligibility}','true','show restored billing eligibility for the retained booking')
from public.admin_agent_write_proposals p where p.thread_id=md5('class reactivate')::uuid;
select is(p.domain_review#>>'{classScheduleNotificationRecipients,0,student}','10000000-0000-0000-0000-000000000002',
  'the timetable review includes the existing Class notification recipient')
from public.admin_agent_write_proposals p where p.thread_id=md5('class reactivate')::uuid;
update public.sessions_students a set planned_absence=true,absence_billing_treatment='credit'
from public.sessions s where s.id=a.session_id and s.id in (select id from class_future_billing_fixture)
  and a.student_id='10000000-0000-0000-0000-000000000002';
select is(pg_temp.decide('class reactivate'),'failed','a concurrent absence treatment change invalidates reactivation approval');
select throws_ok($$select pg_temp.propose('class reactivate with credit','change_admin_class','a5320000-0000-4000-8000-000000000054',
  pg_temp.future_class_schedule())$$,'PT422',null,'a timetable edit hands off the new explicit absence on this protected Session');
select is((select status::text from public.sessions where id in (select id from class_future_billing_fixture)),
  'INACTIVE','the protected Session is unchanged after the handoff');
update public.sessions set status='ACTIVE' where id in (select id from class_future_billing_fixture);
insert into public.sessions(id,type,class_id,subject_id,start_at,end_at,status,calendar_tombstone_until)
select 'a5320000-0000-4000-8000-000000000057',s.type,s.class_id,s.subject_id,s.start_at,s.end_at,'INACTIVE',now()+interval '1 day'
from public.sessions s where s.id in (select id from class_future_billing_fixture) and s.status='ACTIVE';
select throws_ok($$select pg_temp.propose('ambiguous occurrence','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select pg_temp.future_class_schedule()
))$$,'PT422',null,'an active occurrence and a matching tombstone cannot produce an ambiguous approval');
select ok(pg_temp.propose('class remove staff','remove_admin_class_staff','a5320000-0000-4000-8000-000000000020',
  jsonb_build_object('staff_id','a5320000-0000-4000-8000-000000000001','effective_date',current_date+13)) is not null,
  'prepare a date-bound end to a Class staff assignment');
select is(pg_temp.decide('class remove staff'),'applied','end Class staffing through its ordinary propagation');
select throws_ok($$select pg_temp.propose('class staff active until end','add_admin_class_staff','a5320000-0000-4000-8000-000000000020',
  jsonb_build_object('staff_id','a5320000-0000-4000-8000-000000000001','effective_date',current_date+10))$$,
  'PT422',format('Existing coverage ends on %s Adelaide time. Review the overlap with the requested ongoing assignment in Class staffing at /classes/a5320000-0000-4000-8000-000000000020.',
    to_char(current_date+13, 'FMDD Mon YYYY') || ' 00:00'),
  'an ongoing start overlapping current finite coverage discloses the scheduled end and hands off');
select is((select count(*) from public.admin_agent_write_proposals where thread_id=md5('class staff active until end')::uuid),
  0::bigint,'the overlap creates no approval');
select is((select count(*) from public.classes_staff where class_id='a5320000-0000-4000-8000-000000000020'
  and staff_id='a5320000-0000-4000-8000-000000000001'),1::bigint,'an overlapping Class Staff re-add leaves one assignment');

select throws_ok($$select pg_temp.propose('staff scheduled end correction','remove_admin_class_staff','a5320000-0000-4000-8000-000000000020',
  jsonb_build_object('staff_id','a5320000-0000-4000-8000-000000000001','effective_date',current_date+12))$$,
  'PT422',format(
    'This Staff assignment is scheduled to end on %s Adelaide time. Changing that end is unavailable here. View the assignment at /classes/a5320000-0000-4000-8000-000000000020.',
    to_char(current_date+13, 'FMDD Mon YYYY') || ' 00:00'
  ),'a different end surfaces the saved date before any write');
select is((select unassigned_at from public.classes_staff
  where class_id='a5320000-0000-4000-8000-000000000020' and staff_id='a5320000-0000-4000-8000-000000000001'),
  (current_date+13)::timestamp at time zone 'Australia/Adelaide','the held request keeps the original scheduled end');
select throws_ok($$select pg_temp.propose('staff later assignment','add_admin_class_staff','a5320000-0000-4000-8000-000000000020',
  jsonb_build_object('staff_id','a5320000-0000-4000-8000-000000000001','effective_date',current_date+16))$$,
  'PT422','Use Class staffing at /classes/a5320000-0000-4000-8000-000000000020 to review this future assignment and its Tutor access.',
  'adding a future open interval hands off when earlier coverage already has an end');
-- The ordinary manual workflow can already contain later coverage intervals.
insert into public.classes_staff(id,class_id,staff_id,assigned_at,assigned_by)
values ('a5320000-0000-4000-8000-000000000105','a5320000-0000-4000-8000-000000000020','a5320000-0000-4000-8000-000000000001',
  (current_date+16)::timestamp at time zone 'Australia/Adelaide','00000000-0000-0000-0000-000000000001');
insert into public.classes_staff(id,class_id,staff_id,assigned_at,unassigned_at,assigned_by)
values('a5320000-0000-4000-8000-000000000083','a5320000-0000-4000-8000-000000000020',
  'a5320000-0000-4000-8000-000000000077',now()-interval '10 days',now()-interval '5 days','00000000-0000-0000-0000-000000000001');
select throws_ok($$select pg_temp.propose('historical Staff end correction','remove_admin_class_staff','a5320000-0000-4000-8000-000000000020',
  jsonb_build_object('staff_id','a5320000-0000-4000-8000-000000000077','effective_date',current_date+12))$$,
  'PT422',null,'a different end on a historical Staff interval needs a correction');
insert into public.sessions(id,type,class_id,subject_id,start_at,end_at,status)
select gen_random_uuid(),'CLASS',c.id,c.subject_id,fixture.start_at,fixture.start_at+interval '1 hour','ACTIVE'
from public.classes c cross join lateral (
  select (current_date+offset_day+45)::timestamptz start_at from generate_series(1,51) offset_day
) fixture where c.id='a5320000-0000-4000-8000-000000000020';
select ok(pg_temp.propose('staff scheduled end retry','remove_admin_class_staff','a5320000-0000-4000-8000-000000000020',
  jsonb_build_object('staff_id','a5320000-0000-4000-8000-000000000001','effective_date',current_date+13)) is not null,
  'an exact retry receives the scheduled Staff end');
select ok(p.domain_review->'alreadyCurrent'='true'::jsonb and p.domain_review->>'unassigned_at' is not null
  and not exists (select 1 from jsonb_array_elements(p.domain_review->'affectedSessions') a where a->>'coverage'='Remove coverage'),
  'the retry binds the actual end without claiming removal')
from public.admin_agent_write_proposals p where p.thread_id=md5('staff scheduled end retry')::uuid;
select is(pg_temp.decide('staff scheduled end retry'),'applied','the exact Staff end retry leaves current staffing in place');
select is(p.domain_review->'affectedSessions','[]'::jsonb,'an unchanged end excludes later staffing even when it covers more than 50 Sessions')
from public.admin_agent_write_proposals p where p.thread_id=md5('staff scheduled end retry')::uuid;

select ok(pg_temp.propose('large Class exact Staff start retry','add_admin_class_staff','a5320000-0000-4000-8000-000000000020',
  jsonb_build_object('staff_id','a5320000-0000-4000-8000-000000000001','effective_date',current_date+16)) is not null,
  'existing coverage in a Class with more than 50 Sessions still produces an exact no-op');
select is(p.domain_review->'affectedSessions','[]'::jsonb,'a matching start claims zero affected Sessions')
from public.admin_agent_write_proposals p where p.thread_id=md5('large Class exact Staff start retry')::uuid;
select is(pg_temp.decide('large Class exact Staff start retry'),'applied','the matching start does not create another assignment');

reset role;
insert into public.notes_documents(id,title,content,created_by) values
 ('a5320000-0000-4000-8000-000000000030','Fictional revocation fixture','{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Fictional approved instructions"}]}]}',
  '00000000-0000-0000-0000-000000000001');
select public.publish_workspace_skill('a5320000-0000-4000-8000-000000000031',id,admin_revision,
 'Fictional scope','00000000-0000-0000-0000-000000000001',null)
from public.notes_documents where id='a5320000-0000-4000-8000-000000000030';
set local role authenticated;
select ok(pg_temp.propose('skill','create_admin_staff',null,
  '{"profile":{"first_name":"Fictional","last_name":"Revoked Skill"},"_skillRevisionIds":["a5320000-0000-4000-8000-000000000031"]}') is not null,
  'an approval may bind a published skill revision');
reset role;
select public.revoke_workspace_skill('a5320000-0000-4000-8000-000000000030','a5320000-0000-4000-8000-000000000031');
set local role authenticated;
select is(pg_temp.decide('skill'),'failed','revoked guidance cannot authorize a pending proposal');
select is((select count(*) from public.staff where last_name='Revoked Skill'),0::bigint,'revocation leaves business data unchanged');
select is((select skill_citations#>>'{0,title}' from public.admin_agent_write_proposals where thread_id=md5('skill')::uuid),
  'Fictional revocation fixture','the actor retains the historical title after revocation');
select is((select skill_citations#>>'{0,documentId}' from public.admin_agent_write_proposals where thread_id=md5('skill')::uuid),
  'a5320000-0000-4000-8000-000000000030','the historical attribution retains the Files link target');
select ok((select skill_citations#>>'{0,revision}' is not null and not (skill_citations->0 ? 'content')
  from public.admin_agent_write_proposals where thread_id=md5('skill')::uuid),
  'the receipt retains revision identity without retaining unpublished procedure content');
select is((select count(*) from public.workspace_skill_revisions where id='a5320000-0000-4000-8000-000000000031'),
  0::bigint,'the actor still cannot retrieve the revoked procedure through Files');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*) from public.admin_agent_write_proposals where thread_id=md5('skill')::uuid),
  0::bigint,'another AdminStaff cannot read private receipt citations');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';


reset role;
create temporary table absence_billing_cases as
select state, md5('agent-bill-session-' || state)::uuid session_id,
  md5('agent-bill-student-' || state)::uuid student_id, md5('agent-bill-assignment-' || state)::uuid assignment_id,
  md5('agent-bill-invoice-' || state)::uuid invoice_id
from unnest(array['open','paid','draft']) state;
insert into public.students(id,first_name,last_name,status)
select student_id,'Fictional','Agent ' || state,'ACTIVE' from absence_billing_cases;
insert into public.sessions(id,type,subject_id,billing_type,start_at,end_at,status)
select session_id,'DRAFTING',(select c.subject_id from public.classes c where c.id='20000000-0000-0000-0000-000000000001'),
  'DRAFTING', now()+interval '20 days', now()+interval '20 days 1 hour','ACTIVE' from absence_billing_cases;
insert into public.sessions_students(id,session_id,student_id)
select assignment_id,session_id,student_id from absence_billing_cases;
insert into public.invoices(id,student_id,stripe_invoice_id,invoice_date,amount_due_cents,amount_paid_cents,currency,status)
select invoice_id,student_id,'in_dev532_fictional_' || state,current_date,7000,
  case when state='paid' then 7000 else 0 end,'AUD',state from absence_billing_cases;
insert into public.invoice_items(invoice_id,sessions_students_id,stripe_invoice_item_id,amount_cents,
  description,is_subsidy,is_fee,line_kind,session_id,student_id)
select invoice_id,assignment_id,'ii_dev532_fictional_' || state,7000,'Fictional absence',false,false,
  'session_charge',session_id,student_id from absence_billing_cases;
insert into public.invoice_items(invoice_id,sessions_students_id,stripe_invoice_item_id,amount_cents,
  description,is_subsidy,is_fee,session_id,student_id)
select invoice_id,assignment_id,'ii_dev532_fee_' || state,500,'Fictional processing fee',false,true,
  session_id,student_id from absence_billing_cases;
grant select on absence_billing_cases to authenticated;
set local role authenticated;
select ok(pg_temp.propose('absence invoice ' || state,'log_admin_student_absence',student_id,
  jsonb_build_object('notice','extended','reasonCategory','extended_absence',
    'operations',jsonb_build_array(jsonb_build_object(
      'original_sessions_students_id',assignment_id,'billing_treatment','credit','target_session_id',null
    )))) is not null,'prepare an absence with a ' || state || ' invoice')
from absence_billing_cases;
select is(p.domain_review#>>'{affectedSessions,0,originalBilling,expectedEffect}',case c.state
    when 'open' then 'Credit note against the open invoice'
    when 'paid' then 'Credit note applied to the customer balance'
    when 'draft' then
      'Wait for finalization. If the invoice is open, reduce its amount due. If it is paid, apply the credit to the customer balance.'
  end,'preview the actual ' || c.state || ' invoice rule')
from absence_billing_cases c join public.admin_agent_write_proposals p on p.thread_id=md5('absence invoice ' || c.state)::uuid;
select is((p.domain_review#>>'{affectedSessions,0,originalBilling,expectedAdjustmentCents}')::integer,
  7500,'the reviewed ' || c.state || ' credit includes the associated fee')
from absence_billing_cases c join public.admin_agent_write_proposals p on p.thread_id=md5('absence invoice ' || c.state)::uuid;
select is(pg_temp.decide('absence invoice ' || state),'applied','save an absence with a ' || state || ' invoice')
from absence_billing_cases;
select is((select count(*) from public.session_billing_adjustments a where a.sessions_students_id=c.assignment_id and a.kind='credit_note' and a.status='pending' and a.amount_cents=7500),
  1::bigint,'write one durable pending adjustment for the ' || state || ' invoice')
from absence_billing_cases c;
select is(jsonb_array_length(p.domain_result->'billingAdjustmentIds'),1,'receipt retains the ' || c.state || ' adjustment ID')
from absence_billing_cases c join public.admin_agent_write_proposals p on p.thread_id=md5('absence invoice ' || c.state)::uuid;

reset role;
insert into public.sessions(id, type, class_id, subject_id, start_at, end_at, status)
select 'a5320000-0000-4000-8000-000000000050','CLASS',c.id,c.subject_id,
  now()-interval '2 days',now()-interval '2 days'+interval '1 hour','ACTIVE'
from public.classes c where c.id='20000000-0000-0000-0000-000000000001';
insert into public.sessions(id,type,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000051','TRIAL_SESSION',now()+interval '30 days',now()+interval '30 days 1 hour','ACTIVE');
insert into public.sessions(id,type,subject_id,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000052','DRAFTING',c.subject_id,
  now()-interval '2 hours',now()-interval '1 hour','ACTIVE'
from public.classes c where c.id='20000000-0000-0000-0000-000000000001';
insert into public.sessions_students(id,session_id,student_id)
select 'a5320000-0000-4000-8000-000000000053','a5320000-0000-4000-8000-000000000052',student_id
from absence_billing_cases where state='draft';
insert into public.invoice_session_reservations(sessions_students_id,operation_id,origin)
values ('a5320000-0000-4000-8000-000000000053','a5320000-0000-4000-8000-000000000070','session_runner');
set local role authenticated;
select throws_ok($$select pg_temp.propose('reserved invoice absence','log_admin_student_absence',
  (select student_id from absence_billing_cases where state='draft'),
  '{"notice":"late","reasonCategory":"approved_absence","operations":[{"original_sessions_students_id":"a5320000-0000-4000-8000-000000000053","billing_treatment":"charge"}]}')$$,
  'PT422',null,'invoice reservation forces handoff before an absence changes billing');
reset role;
delete from public.invoice_session_reservations where operation_id='a5320000-0000-4000-8000-000000000070';
update public.students set email='dev532.ordinary.unbilled@example.test'
where id=(select student_id from absence_billing_cases where state='draft');
insert into public.students_billing(student_id,stripe_customer_id)
select student_id,'cus_dev532_unbilled_existing_fixture' from absence_billing_cases where state='draft';
select pg_temp.use_fictional_default_card(student_id) from absence_billing_cases where state='draft';
set local role authenticated;
select ok(pg_temp.propose('unbilled keep charge','log_admin_student_absence',
  (select student_id from absence_billing_cases where state='draft'),
  '{"notice":"late","reasonCategory":"approved_absence","operations":[{"original_sessions_students_id":"a5320000-0000-4000-8000-000000000053","billing_treatment":"charge"}]}')
  is not null,'review an unbilled keep-charge absence after the cutoff');
select is(p.domain_review#>>'{affectedSessions,0,originalBilling,expectedEffect}',
  'Queue a Session charge eligible for immediate processing','show that the unbilled charge can run immediately')
from public.admin_agent_write_proposals p where p.thread_id=md5('unbilled keep charge')::uuid;
select ok(p.domain_review#>'{affectedSessions,0,originalBilling,estimatedPriceBasis}' is not null,
  'bind the current pricing evidence for the unbilled charge')
from public.admin_agent_write_proposals p where p.thread_id=md5('unbilled keep charge')::uuid;
select is(pg_temp.decide('unbilled keep charge'),'applied','save the reviewed unbilled absence');
select is((select domain_review->>'reasonCategory' from public.admin_agent_write_proposals
  where thread_id=md5('unbilled keep charge')::uuid),
  'admin_discretion','the late notice shows the native audit category despite an old category input');
select ok(exists (select 1 from public.session_billing_adjustments
  where sessions_students_id='a5320000-0000-4000-8000-000000000053' and kind='session_charge'
    and next_attempt_at<=now()),'the durable charge is ready at the reviewed time');
select throws_ok($$select pg_temp.propose('mislabelled session','create_admin_session',null,
  jsonb_build_object('session',jsonb_build_object('type','DRAFTING','start_at',now()+interval '2 days',
    'end_at',now()+interval '2 days 1 hour','billing_type',null,
    'subject_id',(select subject_id from public.classes where id='20000000-0000-0000-0000-000000000001'))))$$,
  'PT422',null,'a billable Drafting Session cannot be proposed as non-billable');
select throws_ok($$select pg_temp.propose('drafting without subject','create_admin_session',null,
  jsonb_build_object('session',jsonb_build_object('type','DRAFTING','start_at',now()+interval '2 days',
    'end_at',now()+interval '2 days 1 hour')))$$,'PT422',null,'Drafting uses the ordinary required Subject');
select throws_ok($$select pg_temp.propose('trial text hold','add_admin_session_student','a5320000-0000-4000-8000-000000000051',
  jsonb_build_object('person_id',(select student_id from absence_billing_cases where state='open')))$$,
  'PT422',null,'specialised Trial bookings use the existing confirmation workflow while the direct Agent action is held');
select ok(pg_temp.propose('trial edit','change_admin_session','a5320000-0000-4000-8000-000000000051',
  jsonb_build_object('session',jsonb_build_object('end_at',now()+interval '30 days 2 hours'),'send_automated_texts',false)) is not null,
  'a normal trial occurrence edit is distinct from adding a Student to it');
select is(pg_temp.decide('trial edit'),'applied','save the reviewed edit using the ordinary text opt-out');
select throws_ok($$select pg_temp.propose('trial edit with texts','change_admin_session','a5320000-0000-4000-8000-000000000051',
  jsonb_build_object('session',jsonb_build_object('end_at',now()+interval '30 days 3 hours'),'send_automated_texts',true))$$,
  'PT422',null,'text-enabled specialised timing changes go to Session Details while the owner decision is pending');
select throws_ok($$select pg_temp.propose('retype trial with texts','change_admin_session','a5320000-0000-4000-8000-000000000051',
  jsonb_build_object('session',jsonb_build_object('type','ADMIN_MEETING','end_at',now()+interval '30 days 3 hours'),
    'send_automated_texts',true))$$,
  'PT422',null,'retyping the occurrence cannot bypass the specialised pre-write handoff');

reset role;
insert into public.sessions(id,type,start_at,end_at,subject_id,status)
select 'a5320000-0000-4000-8000-000000000075','DRAFTING',
  (((now() at time zone 'Australia/Adelaide')::date+30)+time '09:00') at time zone 'Australia/Adelaide',
  (((now() at time zone 'Australia/Adelaide')::date+30)+time '10:00') at time zone 'Australia/Adelaide',
  c.subject_id,'ACTIVE' from public.classes c where c.id='20000000-0000-0000-0000-000000000001';
insert into public.sessions_students(id,session_id,student_id)
select 'a5320000-0000-4000-8000-000000000076','a5320000-0000-4000-8000-000000000075',student_id from absence_billing_cases where state='paid';
insert into public.students_billing(student_id,stripe_customer_id)
select student_id,'cus_dev532_fictional' from absence_billing_cases where state='open';
select pg_temp.use_fictional_default_card(student_id) from absence_billing_cases where state='open';
set local role authenticated;
select throws_ok($$select pg_temp.propose('session booked price hold','change_admin_session','a5320000-0000-4000-8000-000000000075',
  (select jsonb_build_object('session',jsonb_build_object('end_at',end_at+interval '1 hour'),'send_automated_texts',false)
  from public.sessions where id='a5320000-0000-4000-8000-000000000075'))$$,
  'PT422','This change can affect the charge or billing day for a booked Session. Review it in AdminWeb at /sessions/a5320000-0000-4000-8000-000000000075.',
  'a duration edit that reprices the booking hands off even with no invoice or reservation yet');
select throws_ok($$select pg_temp.propose('session booked day hold','change_admin_session','a5320000-0000-4000-8000-000000000075',
  (select jsonb_build_object('session',jsonb_build_object('start_at',start_at+interval '24 hours',
    'end_at',end_at+interval '24 hours'),'send_automated_texts',false)
  from public.sessions where id='a5320000-0000-4000-8000-000000000075'))$$,
  'PT422',null,'a same-price move to another Adelaide billing day also hands off');
select throws_ok($$select pg_temp.propose('session booked remove charge','change_admin_session','a5320000-0000-4000-8000-000000000075',
  '{"session":{"type":"ADMIN_MEETING","subject_id":null},"send_automated_texts":false}')$$,
  'PT422',null,'removing a booked Session charge also hands off');
update public.sessions set start_at=start_at+interval '200 microseconds',end_at=end_at+interval '200 microseconds'
where id='a5320000-0000-4000-8000-000000000075';
insert into public.billing_pricing_overrides(subject_id,billing_type,hourly_rate_cents,currency,effective_from,effective_until)
select s.subject_id,s.billing_type,b.hourly_rate_cents+500,'AUD',s.start_at+interval '300 microseconds',s.start_at+interval '5 minutes'
from public.sessions s join public.billing_pricing b on b.billing_type=s.billing_type
where s.id='a5320000-0000-4000-8000-000000000075'
on conflict (subject_id,billing_type) do update set hourly_rate_cents=excluded.hourly_rate_cents,currency=excluded.currency,
  effective_from=excluded.effective_from,effective_until=excluded.effective_until;
select throws_ok($$select pg_temp.propose('session crosses millisecond pricing','change_admin_session','a5320000-0000-4000-8000-000000000075',(
  select jsonb_build_object('session',jsonb_build_object('start_at',start_at+interval '5 minutes',
    'end_at',end_at+interval '5 minutes'),'send_automated_texts',false)
  from public.sessions where id='a5320000-0000-4000-8000-000000000075'
))$$,'PT422',null,'the rate selection matches Date millisecond precision at the start and expiry');
update public.sessions set end_at=start_at+interval '11 minutes' where id='a5320000-0000-4000-8000-000000000075';
update public.billing_pricing set hourly_rate_cents=2551 where billing_type='DRAFTING';
insert into public.billing_pricing_overrides(subject_id,billing_type,hourly_rate_cents,currency,effective_from,effective_until)
select s.subject_id,s.billing_type,2550,'AUD',s.start_at-interval '1 hour',s.start_at+interval '5 minutes'
from public.sessions s where s.id='a5320000-0000-4000-8000-000000000075'
on conflict (subject_id,billing_type) do update set hourly_rate_cents=excluded.hourly_rate_cents,currency=excluded.currency,
  effective_from=excluded.effective_from,effective_until=excluded.effective_until;
select throws_ok($$select pg_temp.propose('session crossing billing rounding','change_admin_session','a5320000-0000-4000-8000-000000000075',(
  select jsonb_build_object('session',jsonb_build_object('start_at',start_at+interval '5 minutes',
    'end_at',end_at+interval '5 minutes'),'send_automated_texts',false)
  from public.sessions where id='a5320000-0000-4000-8000-000000000075'
))$$,'PT422',null,'the gate matches the runner at an 11-minute half-cent boundary');
update public.sessions set end_at=start_at+interval '1 hour' where id='a5320000-0000-4000-8000-000000000075';
insert into public.billing_pricing_overrides(subject_id,billing_type,hourly_rate_cents,currency,effective_from,effective_until)
select s.subject_id,b.billing_type,b.hourly_rate_cents,b.currency,s.start_at-interval '1 hour',s.start_at+interval '5 minutes'
from public.sessions s join public.billing_pricing b on b.billing_type=s.billing_type
where s.id='a5320000-0000-4000-8000-000000000075'
on conflict (subject_id,billing_type) do update set hourly_rate_cents=excluded.hourly_rate_cents,currency=excluded.currency,
  effective_from=excluded.effective_from,effective_until=excluded.effective_until;
select ok(pg_temp.propose('session booked same price','change_admin_session','a5320000-0000-4000-8000-000000000075',
  (select jsonb_build_object('session',jsonb_build_object('start_at',start_at+interval '5 minutes',
    'end_at',end_at+interval '5 minutes'),'send_automated_texts',false)
  from public.sessions where id='a5320000-0000-4000-8000-000000000075')) is not null,
  'a same-day move out of an equal-price override retains direct editing');
select is(pg_temp.decide('session booked same price'),'applied','apply the reviewed same-day and same-price edit through the normal path');
select is(domain_result->>'billing','Saved. 1 of 1 Student bookings are eligible under current billing rules. Zero invoice adjustments.',
  'the applied same-price timing receipt reports eligibility and the saved billing outcome')
from public.admin_agent_write_proposals where thread_id=md5('session booked same price')::uuid;
insert into public.student_subsidies(student_id,subject_id,billing_type,price_cents,currency,effective_from)
select a.student_id,s.subject_id,s.billing_type,0,'AUD',s.start_at-interval '1 hour'
from public.sessions s join public.sessions_students a on a.session_id=s.id
where a.id='a5320000-0000-4000-8000-000000000076';
select ok(pg_temp.propose('session booked covered duration','change_admin_session','a5320000-0000-4000-8000-000000000075',
  (select jsonb_build_object('session',jsonb_build_object('end_at',end_at+interval '20 minutes'),'send_automated_texts',false)
  from public.sessions where id='a5320000-0000-4000-8000-000000000075')) is not null,
  'changing a fully subsidised Session duration while keeping the billing day preserves the zero-dollar price');
select is(pg_temp.decide('session booked covered duration'),'applied','apply the reviewed zero-dollar duration edit');
select throws_ok($$select pg_temp.propose('linked billing name','change_admin_student',
  (select student_id from absence_billing_cases where state='open'),'{"profile":{"first_name":"Fictional Updated"}}')$$,
  'PT422',null,'linked billing names use the normal Student flow pending the owner decision');
select ok(pg_temp.propose('linked billing school','change_admin_student',
  (select student_id from absence_billing_cases where state='open'),'{"profile":{"school":"Fictional Secondary"}}') is not null,
  'an ordinary Student profile edit remains available when a billing customer exists');
select is(pg_temp.decide('linked billing school'),'applied','ordinary fields of the linked Student save normally');
select throws_ok($$select pg_temp.propose('unlinked student identity hold','change_admin_student',
  (select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid),
  '{"profile":{"first_name":"A changed fictional name"}}')$$,
  'PT422',null,'an existing Student identity hands off even before a first invoice or Stripe setup');

insert into public.sessions_students(id,session_id,student_id,planned_absence,absence_billing_treatment)
select 'a5320000-0000-4000-8000-000000000059','a5320000-0000-4000-8000-000000000050',student_id,true,'credit'
from absence_billing_cases where state='paid';
select ok(pg_temp.propose('enrolment retains credit','enrol_admin_student','20000000-0000-0000-0000-000000000001',
  jsonb_build_object('student_id',(select student_id from absence_billing_cases where state='paid'),
     'effective_date',(select (start_at at time zone 'Australia/Adelaide')::date from public.sessions
      where id='a5320000-0000-4000-8000-000000000050'))) is not null,'review Class enrolment with an existing credit-treatment assignment');
select is(entry->>'billable','false','the retained credit treatment makes the existing assignment ineligible')
from public.admin_agent_write_proposals p
cross join lateral jsonb_array_elements(p.domain_review->'affectedSessions') entry
where p.thread_id=md5('enrolment retains credit')::uuid and entry->>'existingAssignment'='a5320000-0000-4000-8000-000000000059';
update public.sessions_students set absence_billing_treatment='charge' where id='a5320000-0000-4000-8000-000000000059';
select is(pg_temp.decide('enrolment retains credit'),'failed','a change to the retained assignment requires fresh approval');

select ok(pg_temp.propose('late enrolment','enrol_admin_student','20000000-0000-0000-0000-000000000001',
  jsonb_build_object('student_id',(select student_id from absence_billing_cases where state='open'),
     'effective_date',(select (start_at at time zone 'Australia/Adelaide')::date from public.sessions
      where id='a5320000-0000-4000-8000-000000000050'))) is not null,'prepare a date-bound Class placement including an already started Session');
select ok(exists (
  select 1 from public.admin_agent_write_proposals p
  cross join lateral jsonb_array_elements(p.domain_review->'affectedSessions') entry
  where p.thread_id=md5('late enrolment')::uuid and entry->>'session'='a5320000-0000-4000-8000-000000000050'
    and entry->>'billingTiming'='Queue late-enrolment charge now'
),'the approval distinguishes late-enrolment billing from future eligibility');
select is(pg_temp.decide('late enrolment'),'applied','apply the backdated Class placement through its ordinary domain workflow');
select ok(exists (
  select 1 from public.admin_agent_write_proposals p
  cross join lateral jsonb_array_elements_text(p.domain_result->'billingAdjustmentIds') receipt(adjustment_id)
  join public.session_billing_adjustments a on a.id=receipt.adjustment_id::uuid
  join public.sessions_students ss on ss.id=a.sessions_students_id
  where p.thread_id=md5('late enrolment')::uuid and a.reason_category='late_enrolment'
    and ss.session_id='a5320000-0000-4000-8000-000000000050'
),'the approved enrolment receipt retains the queued late-enrolment charge');

reset role;
select is((select count(*) from public.domain_events e where e.payload->>'admin_agent_proposal_id' = (
  select id::text from public.admin_agent_write_proposals where thread_id = md5('staff-swap')::uuid) and actor_staff_id = '00000000-0000-0000-0000-000000000001'),
  1::bigint, 'one Staff swap event is linked to the Agent approval and its signed-in actor');
set local role authenticated;
select ok(pg_temp.propose('duplicate placement class','create_admin_class',null,jsonb_build_object('schedule',jsonb_build_object(
  'class_id','a5320000-0000-4000-8000-000000000084','session_type','CLASS',
  'subject_id',(select subject_id from public.classes where id='20000000-0000-0000-0000-000000000001'),
  'billing_type','CLASS','cohort_label','Fictional Class duplicate coverage','status','ACTIVE',
  'schedule_type','CUSTOM','start_date',current_date+55,'end_date',current_date+65,
  'effective_from',current_date+55,'timezone','Australia/Adelaide',
  'custom_sessions',jsonb_build_array(jsonb_build_object('date',current_date+60,'start_time','17:00','end_time','18:00'),
    jsonb_build_object('date',current_date+60,'start_time','19:00','end_time','20:00'))
))) is not null,'review a Class with two same-day Sessions');
select is(pg_temp.decide('duplicate placement class'),'applied','materialize a separate two-slot Class fixture');
insert into public.classes_students(id,class_id,student_id,enrolled_at,enrolled_by) values
  ('a5320000-0000-4000-8000-000000000085','a5320000-0000-4000-8000-000000000084','10000000-0000-0000-0000-000000000002',
    now()-interval '2 days','00000000-0000-0000-0000-000000000001'),
  ('a5320000-0000-4000-8000-000000000086','a5320000-0000-4000-8000-000000000084','10000000-0000-0000-0000-000000000002',
    now()-interval '1 day','00000000-0000-0000-0000-000000000001');
select throws_ok($$select pg_temp.propose('duplicate effective placements','change_admin_class','a5320000-0000-4000-8000-000000000084',(
  select jsonb_set(properties,'{schedule,custom_sessions}',jsonb_build_array(
    jsonb_build_object('date',current_date+60,'start_time','16:00','end_time','17:00')))
  from public.admin_agent_write_proposals where thread_id=md5('duplicate placement class')::uuid
))$$,'PT422',null,'two enrolments cannot stand in for two billable appointments when only one slot will be created');
select ok(pg_temp.propose('quote future added Class booking','change_admin_class','a5320000-0000-4000-8000-000000000084',(
  select jsonb_set(properties,'{schedule,custom_sessions}',(properties#>'{schedule,custom_sessions}') || jsonb_build_array(
    jsonb_build_object('date',current_date+61,'start_time','17:00','end_time','18:00')))
  from public.admin_agent_write_proposals where thread_id=md5('duplicate placement class')::uuid
)) is not null,'review a future charge without replacing a booking');
select ok(jsonb_array_length(p.domain_review#>'{scheduledRoster,2,studentAssignments}')=1
  and jsonb_typeof(p.domain_review#>'{scheduledRoster,2,studentAssignments,0,estimatedPriceBasis}')='object',
  'bind an available price estimate for each unique future covered placement')
from public.admin_agent_write_proposals p where p.thread_id=md5('quote future added Class booking')::uuid;
insert into public.sessions(id,type,class_id,subject_id,start_at,end_at,status,schedule_origin,original_start_at,original_end_at)
select 'a5320000-0000-4000-8000-000000000087','CLASS',c.id,c.subject_id,
  (current_date+70)::timestamptz,(current_date+70)::timestamptz+interval '1 hour','INACTIVE','GENERATED',
  (current_date+70)::timestamptz,(current_date+70)::timestamptz+interval '1 hour'
from public.classes c where c.id='a5320000-0000-4000-8000-000000000084';
insert into public.classes_staff(id,class_id,staff_id,assigned_at,unassigned_at,assigned_by) values
  ('a5320000-0000-4000-8000-000000000088','a5320000-0000-4000-8000-000000000084','00000000-0000-0000-0000-000000000011',
    (current_date+50)::timestamptz,null,'00000000-0000-0000-0000-000000000001'),
  ('a5320000-0000-4000-8000-000000000089','a5320000-0000-4000-8000-000000000084','00000000-0000-0000-0000-000000000011',
    (current_date+59)::timestamptz,(current_date+61)::timestamptz,'00000000-0000-0000-0000-000000000001');
delete from public.sessions where id='a5320000-0000-4000-8000-000000000087';
select throws_ok($$select pg_temp.propose('Class retired slot','change_admin_class','a5320000-0000-4000-8000-000000000084',(
  select properties from public.admin_agent_write_proposals where thread_id=md5('duplicate placement class')::uuid
))$$,'PT422','This timetable includes a retired Session. Review the schedule or restore its Session at /classes/a5320000-0000-4000-8000-000000000084.',
  'the Class workflow handles a retired pristine slot beyond the shortened timetable');
select ok(pg_temp.propose('Staff end with other coverage','remove_admin_class_staff','a5320000-0000-4000-8000-000000000084',
  jsonb_build_object('staff_id','00000000-0000-0000-0000-000000000011','effective_date',current_date+56)) is not null,
  'review the affected live slots and the second Staff interval');
select is(p.domain_review#>>'{affectedSessions,0,coverage}','Coverage retained by another Class assignment',
  'the existing interval protects coverage in the review')
from public.admin_agent_write_proposals p where p.thread_id=md5('Staff end with other coverage')::uuid;
select is(pg_temp.decide('Staff end with other coverage'),'applied','only end the selected interval through the ordinary workflow');
select is((select count(*) from public.sessions_staff a join public.sessions s on s.id=a.session_id
  where a.staff_id='00000000-0000-0000-0000-000000000011' and s.class_id='a5320000-0000-4000-8000-000000000084'),
  2::bigint,'the ordinary trigger retains both live assignments covered by the second interval');
select is((select count(*) from public.sessions_staff a where a.staff_id='00000000-0000-0000-0000-000000000011'
  and a.session_id='a5320000-0000-4000-8000-000000000087'),1::bigint,'retired coverage is preserved');

insert into public.sessions(id,type,class_id,subject_id,start_at,end_at,status,calendar_tombstone_until)
select 'a5320000-0000-4000-8000-000000000093','CLASS',c.id,c.subject_id,
  (current_date+63)::timestamptz,(current_date+63)::timestamptz+interval '1 hour','INACTIVE',now()+interval '50 days'
from public.classes c where c.id='a5320000-0000-4000-8000-000000000084';
select ok(pg_temp.propose('Staff assignment without cancellation tombstones','add_admin_class_staff','a5320000-0000-4000-8000-000000000084',
  jsonb_build_object('staff_id','a5320000-0000-4000-8000-000000000001','effective_date',(now() at time zone 'Australia/Adelaide')::date)) is not null,
  'review Class coverage without canceled calendar occurrences');
select is(pg_temp.decide('Staff assignment without cancellation tombstones'),'applied','the ordinary Staff placement completes');
select is((select count(*) from public.sessions_staff where session_id='a5320000-0000-4000-8000-000000000093'),
  0::bigint,'canceled Sessions cannot gain coverage');

insert into public.sessions(id,type,class_id,subject_id,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000090','CLASS',c.id,c.subject_id,now()-interval '2 days 1 hour',now()-interval '2 days','ACTIVE'
from public.classes c where c.id='a5320000-0000-4000-8000-000000000084';
delete from public.sessions where id='a5320000-0000-4000-8000-000000000090';
insert into public.sessions(id,type,class_id,subject_id,start_at,end_at,status)
select fixture.id::uuid,'CLASS',c.id,c.subject_id,now()-fixture.age,now()-fixture.age+interval '1 hour','ACTIVE'
from public.classes c cross join (values
  ('a5320000-0000-4000-8000-000000000980',interval '5 days'),
  ('a5320000-0000-4000-8000-000000000981',interval '3 days')
) fixture(id,age) where c.id='a5320000-0000-4000-8000-000000000084';
insert into public.students_billing(student_id,stripe_customer_id)
select result_id,'cus_dev532_fictional_historical' from public.admin_agent_write_proposals
where thread_id=md5('student create')::uuid on conflict (student_id) do nothing;
select pg_temp.use_fictional_default_card(result_id) from public.admin_agent_write_proposals
where thread_id=md5('student create')::uuid;
select throws_ok($$select pg_temp.propose('too early historical enrolment','enrol_admin_student',
  'a5320000-0000-4000-8000-000000000084',
  jsonb_build_object('student_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid),
    'effective_date',(now() at time zone 'Australia/Adelaide')::date-5))$$,'PT422',
  'Choose a Session date offered in the Class enrolment at /classes/a5320000-0000-4000-8000-000000000084.',
  'an older past Session cannot start enrolment after another Session has already occurred');
select throws_ok($$select pg_temp.propose('no Session on enrolment date','enrol_admin_student',
  'a5320000-0000-4000-8000-000000000084',
  jsonb_build_object('student_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid),
    'effective_date',(now() at time zone 'Australia/Adelaide')::date+5))$$,'PT422',null,
  'an enrolment date without an eligible Session cannot start enrolment');
select throws_ok($$select pg_temp.propose('backdated enrolment with future Staff coverage','enrol_admin_student',
  'a5320000-0000-4000-8000-000000000084',
  jsonb_build_object('student_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid),
    'effective_date',(now() at time zone 'Australia/Adelaide')::date-3))$$,
  'PT422','Adding this Student would expose their Session before scheduled Staff coverage starts. Review Class staffing at /classes/a5320000-0000-4000-8000-000000000084.',
  'the already propagated future interval holds later Student additions before proposal');
delete from public.sessions_staff a using public.sessions s
where a.session_id=s.id and s.class_id='a5320000-0000-4000-8000-000000000084'
  and a.staff_id='00000000-0000-4000-8000-000000000011';
delete from public.classes_staff where id in ('a5320000-0000-4000-8000-000000000088','a5320000-0000-4000-8000-000000000089');
select ok(pg_temp.propose('backdated enrolment with retired slot','enrol_admin_student','a5320000-0000-4000-8000-000000000084',
  jsonb_build_object('student_id',(select result_id from public.admin_agent_write_proposals where thread_id=md5('student create')::uuid),
    'effective_date',(now() at time zone 'Australia/Adelaide')::date-3)) is not null,'review backdated enrolment across live occurrences');
select is(pg_temp.decide('backdated enrolment with retired slot'),'applied','the native enrolment trigger skips archived slots');
select is((select count(*) from public.sessions_students where session_id='a5320000-0000-4000-8000-000000000090'),0::bigint,
  'archived past Session has no new Student assignment');

select throws_ok($$select pg_temp.propose('gap in Adelaide clocks','create_admin_class',null,(
  select jsonb_build_object('schedule',jsonb_build_object('class_id','a5320000-0000-4000-8000-000000000091',
    'session_type','CLASS','subject_id',c.subject_id,'billing_type','CLASS','cohort_label','Fictional Spring Shift',
    'status','ACTIVE','schedule_type','CUSTOM','start_date',spring.switch_date,'end_date',spring.switch_date,
    'effective_from',spring.switch_date,'timezone','Australia/Adelaide','custom_sessions',jsonb_build_array(
      jsonb_build_object('date',spring.switch_date,'start_time','02:15','end_time','02:30'),
      jsonb_build_object('date',spring.switch_date,'start_time','03:15','end_time','03:30'))))
  from public.classes c cross join lateral (select make_date(extract(year from current_date)::integer+1,10,1) first_oct) oct
    cross join lateral (select oct.first_oct+(7-extract(dow from oct.first_oct)::integer)%7 as switch_date) spring
  where c.id='20000000-0000-0000-0000-000000000001'
))$$,'PT422','The timetable times overlap after timezone conversion. Review the slots at /classes.',
  'non-overlapping wall times cannot collapse into one active occurrence at a daylight-saving transition');

select throws_ok($$select pg_temp.propose('duplicate workbook coordinate','change_admin_workbook',
  (select id from public.workspace_workbooks where title='Fictional DEV-532 Workbook'),
  jsonb_build_object('sheetId',(select public.read_workspace_workbook(id)#>>'{sheets,0,id}'
    from public.workspace_workbooks where title='Fictional DEV-532 Workbook'),
    'expectedGridRevision',(select (public.read_workspace_workbook(id)#>>'{sheets,0,gridRevision}')::bigint
      from public.workspace_workbooks where title='Fictional DEV-532 Workbook'),
    'changes','[{"row":1,"column":1,"input":"First","expectedVersion":1},
    {"row":1,"column":1,"input":"Second","expectedVersion":1}]'::jsonb))$$,
  'PT422','Each worksheet cell may be edited only once per proposal.','reject repeated Workbook coordinates before approval');

select throws_ok($$select pg_temp.propose('nonfinite standalone end','create_admin_session',null,
  jsonb_build_object('session',jsonb_build_object('type','ADMIN_MEETING','start_at',now()+interval '23 days','end_at','infinity')))$$,
  'PT422',null,'reject a nonfinite Session end before approval');

select throws_ok($$do $overlap$
  begin
    insert into public.sessions(id,type,class_id,start_at,end_at,status)
    values ('a5320000-0000-4000-8000-000000000957','ADMIN_MEETING','a5320000-0000-4000-8000-000000000020',
      now()+interval '180 days 31 minutes',now()+interval '180 days 1 hour 31 minutes','ACTIVE');
    perform pg_temp.propose('same Class time across types','create_admin_session',null,
      jsonb_build_object('session',jsonb_build_object('type','CLASS','class_id',s.class_id,
        'start_at',s.start_at,'end_at',s.end_at)))
      from public.sessions s where s.id='a5320000-0000-4000-8000-000000000957';
  end;
$overlap$;$$,
  'PT422','A matching Session already exists.','review the ordinary active Class slot uniqueness even across different Session types');

select throws_ok($$select pg_temp.propose('partial Class slot overlap','create_admin_session',null,
  jsonb_build_object('session',jsonb_build_object('type','CLASS','class_id',s.class_id,
    'start_at',s.start_at+interval '20 minutes','end_at',s.end_at+interval '20 minutes')))
  from public.sessions s where s.id='a5320000-0000-4000-8000-000000000002'$$,
  'PT422',null,'one Session cannot create a partly overlapping slot inside its Class');

select throws_ok($$select pg_temp.propose('single missing Adelaide time','create_admin_class',null,(
  select jsonb_build_object('schedule',jsonb_build_object('class_id','a5320000-0000-4000-8000-000000000094',
    'session_type','CLASS','subject_id',c.subject_id,'billing_type','CLASS','cohort_label','Fictional Spring Clock',
    'status','ACTIVE','schedule_type','CUSTOM','start_date',spring.switch_date,'end_date',spring.switch_date,
    'effective_from',spring.switch_date,'timezone','Australia/Adelaide','custom_sessions',jsonb_build_array(
      jsonb_build_object('date',spring.switch_date,'start_time','02:15','end_time','03:45'))))
  from public.classes c cross join lateral (select make_date(extract(year from current_date)::integer+1,10,1) first_oct) oct
    cross join lateral (select oct.first_oct+(7-extract(dow from oct.first_oct)::integer)%7 as switch_date) spring
  where c.id='20000000-0000-0000-0000-000000000001'
))$$,'PT422','A timetable slot has an ambiguous source or a local time that does not exist in its timezone.',
  'reject a single slot in the missing local hour even when its UTC interval appears valid');

select ok(pg_temp.propose('time with seconds','create_admin_class',null,(
  select jsonb_build_object('schedule',jsonb_build_object('class_id','a5320000-0000-4000-8000-000000000095',
    'session_type','CLASS','subject_id',c.subject_id,'billing_type','CLASS','cohort_label','Fictional Exact Seconds',
    'status','ACTIVE','schedule_type','CUSTOM','start_date',current_date+71,'end_date',current_date+71,
    'effective_from',current_date+71,'timezone','Australia/Adelaide','custom_sessions',jsonb_build_array(
      jsonb_build_object('date',current_date+71,'start_time','17:00:30','end_time','18:00:30'))))
  from public.classes c where c.id='20000000-0000-0000-0000-000000000001'
)) is not null,'both tool and SQL accept the timetable clock with seconds');
select is(pg_temp.decide('time with seconds'),'applied','save the reviewed seconds through the normal timetable API');
select is((select (start_at at time zone 'Australia/Adelaide')::time from public.sessions
  where class_id='a5320000-0000-4000-8000-000000000095' and status='ACTIVE'),'17:00:30'::time,
  'stored start matches the exact clock time that was reviewed');

insert into public.classes_staff(id,class_id,staff_id,assigned_at,unassigned_at,assigned_by)
values ('a5320000-0000-4000-8000-000000000096','a5320000-0000-4000-8000-000000000095',
  '00000000-0000-0000-0000-000000000010',now()-interval '1 day',now()+interval '10 days',
  '00000000-0000-0000-0000-000000000001');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*) from public.vtutor_classes where id='a5320000-0000-4000-8000-000000000095'),
  1::bigint,'Tutor keeps Class access before a scheduled end');
select is((select count(*) from public.vtutor_class_detail where class_id='a5320000-0000-4000-8000-000000000095'),
  1::bigint,'Tutor keeps Class Details before a scheduled end');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
update public.classes_staff set unassigned_at=now() where id='a5320000-0000-4000-8000-000000000096';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*) from public.vtutor_classes where id='a5320000-0000-4000-8000-000000000095'),
  0::bigint,'Tutor Class access ends on the recorded boundary');
select is((select count(*) from public.vtutor_class_detail where class_id='a5320000-0000-4000-8000-000000000095'),
  0::bigint,'Tutor Class Details follows the same end boundary');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';

update public.classes_staff set unassigned_at=now()+interval '10 days'
where id='a5320000-0000-4000-8000-000000000096';
insert into public.classes_staff(id,class_id,staff_id,assigned_at,assigned_by)
values ('a5320000-0000-4000-8000-000000000099','a5320000-0000-4000-8000-000000000095',
  '00000000-0000-0000-0000-000000000010',now()+interval '11 days','00000000-0000-0000-0000-000000000001');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select json_array_length(staff) from public.vtutor_class_detail
  where class_id='a5320000-0000-4000-8000-000000000095'),1,'Tutor Class Details lists each Staff member once');
select is((select staff#>>'{0,classes_staff_id}' from public.vtutor_class_detail
  where class_id='a5320000-0000-4000-8000-000000000095'),'a5320000-0000-4000-8000-000000000096',
  'the Tutor roster prefers the effective assignment to a later assignment');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';

update public.classes_staff set unassigned_at=now() where id='a5320000-0000-4000-8000-000000000096';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*) from public.vtutor_classes where id='a5320000-0000-4000-8000-000000000095'),
  0::bigint,'a later open interval does not grant Tutor Class access in the coverage gap');
select is((select count(*) from public.vtutor_class_detail where class_id='a5320000-0000-4000-8000-000000000095'),
  0::bigint,'the Tutor cannot see the Class roster during that gap');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
update public.classes_staff set assigned_at=now() where id='a5320000-0000-4000-8000-000000000099';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*) from public.vtutor_class_detail where class_id='a5320000-0000-4000-8000-000000000095'),
  1::bigint,'an open assignment grants access at its start boundary');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';

select throws_ok($$select pg_temp.propose('subjectless Class', 'change_admin_class',
  'a5320000-0000-4000-8000-000000000095', (
    select jsonb_set(properties,'{schedule,subject_id}','null'::jsonb)
    from public.admin_agent_write_proposals where thread_id=md5('time with seconds')::uuid
  ))$$,'PT422','A Class Subject is required.','a missing Class subject is surfaced before approval');

insert into public.sessions(id,type,class_id,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000100','ADMIN_MEETING','a5320000-0000-4000-8000-000000000095',
  ((current_date+71)+time '20:00') at time zone 'Australia/Adelaide',
  ((current_date+71)+time '21:00') at time zone 'Australia/Adelaide','ACTIVE');
select throws_ok($$select pg_temp.propose('would retype attached standalone', 'change_admin_class',
  'a5320000-0000-4000-8000-000000000095', (
    select properties from public.admin_agent_write_proposals where thread_id=md5('time with seconds')::uuid
  ))$$,'PT422','This timetable would change the type of an attached Session. Review it at /sessions/a5320000-0000-4000-8000-000000000100.',
  'an attached standalone Session keeps its type when the timetable would overwrite it');
select is((select type from public.sessions where id='a5320000-0000-4000-8000-000000000100'),
  'ADMIN_MEETING'::public.session_type,'the handoff happens before any mutation');

insert into public.sessions(id,type,class_id,subject_id,billing_type,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000097','CLASS',c.id,c.subject_id,'CLASS',
  now()-interval '2 hours',now()-interval '1 hour','ACTIVE'
from public.classes c where c.id='a5320000-0000-4000-8000-000000000095';
insert into public.sessions_staff(session_id,staff_id,type)
values ('a5320000-0000-4000-8000-000000000097','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
insert into public.tutor_logs(id,session_id,created_by,logged_for_staff_id,session_type)
values ('a5320000-0000-4000-8000-000000000098','a5320000-0000-4000-8000-000000000097',
  '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','CLASS');
insert into public.tutor_logs_student_attendance(tutor_log_id,student_id,attended,was_trial,created_by)
values ('a5320000-0000-4000-8000-000000000098','10000000-0000-0000-0000-000000000010',true,true,
  '00000000-0000-0000-0000-000000000001');
-- Preserve the historical Trial snapshot after the ordinary insert derives current status.
update public.tutor_logs_student_attendance set was_trial=true
where tutor_log_id='a5320000-0000-4000-8000-000000000098';
select throws_ok($$select pg_temp.propose('STA trial log booking','add_admin_session_student',
  'a5320000-0000-4000-8000-000000000097','{"person_id":"10000000-0000-0000-0000-000000000010"}')$$,
  'PT422','This Session has a Tutor Log. Review its roster in Session Details at /sessions/a5320000-0000-4000-8000-000000000097.',
  'recorded trial attendance still requires the protected roster handoff');
insert into public.sessions_students(session_id,student_id)
values ('a5320000-0000-4000-8000-000000000097','10000000-0000-0000-0000-000000000010');
reset role;
select is(public.session_student_is_chargeable((select id from public.sessions_students
  where session_id='a5320000-0000-4000-8000-000000000097' and student_id='10000000-0000-0000-0000-000000000010')),
  false,'the recorded trial controls native chargeability for a currently Active Student');
set local role authenticated;
select is((select count(*) from public.session_billing_adjustments
  where sessions_students_id in (select id from public.sessions_students
    where session_id='a5320000-0000-4000-8000-000000000097')),0::bigint,'no late charge is queued for the trial');

select throws_ok($$select pg_temp.propose('overflowing recurring position','change_admin_class','a5320000-0000-4000-8000-000000000020',(
  select jsonb_set(properties,'{schedule,recurring_rows,0,position}','40000')
  from public.admin_agent_write_proposals where thread_id=md5('normal class')::uuid
))$$,'PT422',null,'an overflowing raw recurring position is rejected before proposal');

insert into public.sessions(id,type,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000101','ADMIN_MEETING',now()+interval '4 days',now()+interval '4 days 1 hour','ACTIVE'),
  ('a5320000-0000-4000-8000-000000000102','ADMIN_MEETING',now()+interval '5 days',now()+interval '5 days 1 hour','ACTIVE');
insert into public.sessions_students(id,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000103','a5320000-0000-4000-8000-000000000101','10000000-0000-0000-0000-000000000010'),
  ('a5320000-0000-4000-8000-000000000104','a5320000-0000-4000-8000-000000000102','10000000-0000-0000-0000-000000000010');
select throws_ok($$select pg_temp.propose('absence repeated UUID','log_admin_student_absence',
  '10000000-0000-0000-0000-000000000010','{"notice":"extended","reasonCategory":"approved_absence","operations":[
  {"original_sessions_students_id":"A5320000-0000-4000-8000-000000000103","billing_treatment":"credit"},
  {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000103","billing_treatment":"credit"}]}')$$,
  'PT422',null,'one original assignment cannot enter a batch twice through UUID case');
select ok(pg_temp.propose('absence mixed UUID case','log_admin_student_absence',
  '10000000-0000-0000-0000-000000000010','{"notice":"extended","reasonCategory":"approved_absence","operations":[
  {"original_sessions_students_id":"A5320000-0000-4000-8000-000000000103","billing_treatment":"credit"},
  {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000104","billing_treatment":"credit"}]}') is not null,
  'review exact mixed-case UUID assignments together');
select is(pg_temp.decide('absence mixed UUID case'),'applied','the ordinary absence workflow applies the full approved batch');
select is((select count(*) from public.sessions_students where planned_absence and id in
  ('a5320000-0000-4000-8000-000000000103','a5320000-0000-4000-8000-000000000104')),2::bigint,
  'both reviewed absence decisions are written');

reset role;
insert into public.subjects(id,name,deleted_at)
values ('a5320000-0000-4000-8000-000000000106','Fictional retired subject',now());
set local role authenticated;
select throws_ok($$select pg_temp.propose('retired Class Subject','change_admin_class',
  'a5320000-0000-4000-8000-000000000095',(
    select jsonb_set(properties,'{schedule,subject_id}','"a5320000-0000-4000-8000-000000000106"')
    from public.admin_agent_write_proposals where thread_id=md5('time with seconds')::uuid
  ))$$,'PT422','The Class Subject is unavailable. Review it in Subjects before changing the timetable.',
  'the Agent asks for Subject recovery before proposing a Class with a retired Subject');
select throws_ok($$select pg_temp.propose('retired Session Subject','create_admin_session',null,
  jsonb_build_object('session',jsonb_build_object('type','DRAFTING','subject_id','a5320000-0000-4000-8000-000000000106',
    'start_at',now()+interval '13 days','end_at',now()+interval '13 days 1 hour')))$$,
  'PT422','The Session Subject is unavailable. Review it in Subjects.',
  'a standalone Session cannot attach the retired Subject');

update public.sessions set class_id=null where id='a5320000-0000-4000-8000-000000000100';
update public.sessions set status='INACTIVE',calendar_tombstone_until=now()+interval '80 days'
where class_id='a5320000-0000-4000-8000-000000000095' and start_at>now();
select ok(pg_temp.propose('disclose retained Session restoration','change_admin_class','a5320000-0000-4000-8000-000000000095',(
  select jsonb_set(properties,'{schedule,custom_sessions,0,room}','"Fictional Room Change"')
  from public.admin_agent_write_proposals where thread_id=md5('time with seconds')::uuid
)) is not null,'a pristine future Session can be restored through timetable review');
select is(p.domain_review#>'{scheduledRoster,0,statusChange}','{"before":"INACTIVE","after":"ACTIVE"}'::jsonb,
  'show the previous and planned Session status')
from public.admin_agent_write_proposals p where p.thread_id=md5('disclose retained Session restoration')::uuid;
select is(p.domain_review#>'{scheduledRoster,0,roomChange}','{"before":"Unspecified","after":"Fictional Room Change"}'::jsonb,
  'show the previous and planned room')
from public.admin_agent_write_proposals p where p.thread_id=md5('disclose retained Session restoration')::uuid;
select ok(p.domain_review#>>'{scheduledRoster,0,calendarChange,previous_cancellation_until_at}' is not null,
  'show the cancellation that will be cleared')
from public.admin_agent_write_proposals p where p.thread_id=md5('disclose retained Session restoration')::uuid;
select is(pg_temp.decide('disclose retained Session restoration'),'applied','apply the reviewed restoration');
select is((select count(*) from public.sessions where class_id='a5320000-0000-4000-8000-000000000095'
  and start_at>now() and status='ACTIVE' and room='Fictional Room Change' and calendar_tombstone_until is null),
  1::bigint,'the retained Session matches the exact reviewed effects');

reset role;
insert into public.sessions(id,type,subject_id,billing_type,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000110','DRAFTING',c.subject_id,'DRAFTING',
  now()+interval '47 days',now()+interval '47 days 1 hour','ACTIVE'
from public.classes c where id='20000000-0000-0000-0000-000000000001';
insert into public.sessions_students(id,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000111','a5320000-0000-4000-8000-000000000110','10000000-0000-0000-0000-000000000010');
insert into public.invoices(id,student_id,stripe_invoice_id,invoice_date,amount_due_cents,amount_paid_cents,currency,status)
values ('a5320000-0000-4000-8000-000000000112','10000000-0000-0000-0000-000000000010',
  'in_fictional_prepared_credit_dev532',current_date,7000,0,'AUD','open');
insert into public.invoice_items(id,invoice_id,sessions_students_id,stripe_invoice_item_id,amount_cents,
  description,is_subsidy,is_fee,line_kind,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000113','a5320000-0000-4000-8000-000000000112',
  'a5320000-0000-4000-8000-000000000111','ii_fictional_prepared_credit_dev532',7000,'Fictional booked Session',
  false,false,'session_charge','a5320000-0000-4000-8000-000000000110','10000000-0000-0000-0000-000000000010');
set local role authenticated;
select ok(pg_temp.propose('credit prepared after review','log_admin_student_absence',
  '10000000-0000-0000-0000-000000000010','{"notice":"late","reasonCategory":"approved_absence","operations":[
  {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000111","billing_treatment":"charge"}]}') is not null,
  'review keep-charge while the source invoice has no prepared command');
reset role;
insert into public.session_billing_adjustments(id,sessions_students_id,kind,status,reason_category,source_invoice_item_id,
  idempotency_key,attempt_count,stripe_credit_note_request_version,stripe_credit_note_command)
values ('a5320000-0000-4000-8000-000000000114','a5320000-0000-4000-8000-000000000111','credit_note',
  'processing','approved_absence','a5320000-0000-4000-8000-000000000113','fictional-prepared-credit-dev532',1,1,
  '{"params":{},"idempotencyKey":"fictional-prepared-credit-dev532","sourceInvoiceItemId":"a5320000-0000-4000-8000-000000000113","invoiceId":"a5320000-0000-4000-8000-000000000112","studentId":"10000000-0000-0000-0000-000000000010"}');
update public.session_billing_adjustments set status='retryable' where id='a5320000-0000-4000-8000-000000000114';
set local role authenticated;
select is(pg_temp.decide('credit prepared after review'),'failed',
  'a command prepared after review invalidates the old approval before any absence write');
select throws_ok($$select pg_temp.propose('prepared credit keep charge','log_admin_student_absence',
  '10000000-0000-0000-0000-000000000010','{"notice":"late","reasonCategory":"approved_absence","operations":[
  {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000111","billing_treatment":"charge"}]}')$$,
  'PT422','Billing is processing or needs reconciliation. Review the assignment in Session Details at /sessions/a5320000-0000-4000-8000-000000000110.',
  'a saved retryable credit command hands off before a keep-charge proposal');
select is((select planned_absence from public.sessions_students where id='a5320000-0000-4000-8000-000000000111'),
  false,'the prepared credit handoff leaves the existing absence state unchanged');
select is((select status::text from public.session_billing_adjustments where id='a5320000-0000-4000-8000-000000000114'),
  'retryable','the handoff preserves the immutable work for reconciliation');

select ok(pg_temp.propose('subjectless Homework Help offering','create_admin_class',null,jsonb_build_object('schedule',
  jsonb_build_object('class_id','a5320000-0000-4000-8000-000000000115','session_type','HOMEWORK_HELP',
  'subject_id',null,'billing_type',null,'cohort_label','Fictional Homework Help','status','ACTIVE','schedule_type','CUSTOM',
  'start_date',current_date+77,'end_date',current_date+77,'effective_from',current_date+77,
  'timezone','Australia/Adelaide','custom_sessions',jsonb_build_array(
    jsonb_build_object('date',current_date+77,'start_time','04:00','end_time','05:00'))))) is not null,
  'review a native non-billable Homework Help offering without a Subject');
select throws_ok($$select pg_temp.propose('incompatible Homework Help Subject','create_admin_class',null,(
  select jsonb_set(jsonb_set(properties,'{schedule,class_id}',to_jsonb('a5320000-0000-4000-8000-000000000666'::uuid)),
    '{schedule,subject_id}',to_jsonb((select subject_id from public.classes where id='20000000-0000-0000-0000-000000000001')))
  from public.admin_agent_write_proposals where thread_id=md5('subjectless Homework Help offering')::uuid
))$$,'PT422','Homework Help cannot have a Subject or billing type.',
  'reject a Subject on Homework Help before reviewing or matching a duplicate offering');
select is(pg_temp.decide('subjectless Homework Help offering'),'applied','apply the ordinary Homework Help schedule');
select throws_ok($$select pg_temp.propose('subjectless attachment to Homework Help','create_admin_session',null,
  jsonb_build_object('session',jsonb_build_object('type','CLASS','class_id','a5320000-0000-4000-8000-000000000115',
    'start_at',now()+interval '78 days','end_at',now()+interval '78 days 1 hour')))$$,
  'PT422','The Class is ineligible for this Session.','the Agent surfaces the native attachment invariant before approval');

insert into public.subjects(id,name) values ('a5320000-0000-4000-8000-000000000122','Fictional dated subject access');
insert into public.classes(id,subject_id,day_of_week,start_time,end_time,status,session_type,session_start_date,session_end_date)
values ('a5320000-0000-4000-8000-000000000123','a5320000-0000-4000-8000-000000000122',1,'10:00','11:00','INACTIVE','CLASS',
  current_date-30,current_date-1);
insert into public.classes_staff(id,class_id,staff_id,assigned_at,unassigned_at,assigned_by)
values ('a5320000-0000-4000-8000-000000000124','a5320000-0000-4000-8000-000000000123',
  '00000000-0000-0000-0000-000000000010',now()-interval '1 day',now()+interval '10 days','00000000-0000-0000-0000-000000000001');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}';
select ok(public.can_tutor_access_subject('a5320000-0000-4000-8000-000000000122'),
  'the finite coverage is the only live Class-derived grant');
select is((select count(*) from public.vtutor_class_detail where class_id='a5320000-0000-4000-8000-000000000123'),
  1::bigint,'a live Class with finite coverage appears in Tutor Details');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select public.retire_business_record('class','a5320000-0000-4000-8000-000000000123');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is(public.can_tutor_access_subject('a5320000-0000-4000-8000-000000000122'),false,'a retired Class confers no Subject grant');
select is((select count(*) from public.vtutor_class_detail where class_id='a5320000-0000-4000-8000-000000000123'),
  0::bigint,'retirement removes Class Details from the Tutor');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';

insert into public.sessions(id,type,class_id,subject_id,billing_type,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000125'::uuid,'CLASS'::public.session_type,c.id,c.subject_id,'CLASS'::public.billing_type,
  now()+interval '181 days',now()+interval '181 days 1 hour','ACTIVE'::text
from public.classes c where c.id='20000000-0000-0000-0000-000000000001'
union all
select 'a5320000-0000-4000-8000-000000000126','CLASS',c.id,c.subject_id,'CLASS',
  now()+interval '183 days',now()+interval '183 days 1 hour','ACTIVE'
from public.classes c where c.id='a5320000-0000-4000-8000-000000000095';
insert into public.sessions_students(id,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000127','a5320000-0000-4000-8000-000000000125','10000000-0000-0000-0000-000000000010');
insert into public.sessions_staff(session_id,staff_id,type)
values ('a5320000-0000-4000-8000-000000000126','00000000-0000-0000-0000-000000000010','MAIN_TUTOR')
on conflict (session_id,staff_id) do nothing;
insert into public.tutor_logs(id,session_id,created_by,logged_for_staff_id,session_type)
values ('a5320000-0000-4000-8000-000000000128','a5320000-0000-4000-8000-000000000126',
  '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','CLASS');
insert into public.tutor_logs_student_attendance(tutor_log_id,student_id,attended,created_by)
values ('a5320000-0000-4000-8000-000000000128','10000000-0000-0000-0000-000000000010',true,'00000000-0000-0000-0000-000000000001');
update public.tutor_logs_student_attendance set was_trial=true
where tutor_log_id='a5320000-0000-4000-8000-000000000128';
select ok(pg_temp.propose('replacement actual Trial','log_admin_student_absence','10000000-0000-0000-0000-000000000010',
 '{"notice":"extended","reasonCategory":"approved_absence","operations":[{"original_sessions_students_id":"a5320000-0000-4000-8000-000000000127","billing_treatment":"credit","target_session_id":"a5320000-0000-4000-8000-000000000126"}]}') is not null,
  'review a paid replacement Session with previously recorded Trial attendance');
select is(p.domain_review#>>'{affectedSessions,0,attendance}','No Tutor Log attendance recorded',
  'a missing original attendance record is not presented as recorded nonattendance')
from public.admin_agent_write_proposals p where p.thread_id=md5('replacement actual Trial')::uuid;
select is(p.domain_review#>>'{affectedSessions,0,replacementAttendance,0,wasTrial}','true','review binds actual Trial attendance on the replacement')
from public.admin_agent_write_proposals p where p.thread_id=md5('replacement actual Trial')::uuid;
select is(p.domain_review#>>'{affectedSessions,0,replacementCharge}',null::text,'canonical policy suppresses the estimated replacement charge')
from public.admin_agent_write_proposals p where p.thread_id=md5('replacement actual Trial')::uuid;
select is(pg_temp.decide('replacement actual Trial'),'applied','save the ordinary replacement decision with the reviewed chargeability');
select is((select count(*) from public.session_billing_adjustments a join public.sessions_students ss on a.sessions_students_id=ss.id
  where ss.session_id='a5320000-0000-4000-8000-000000000126' and ss.student_id='10000000-0000-0000-0000-000000000010'),
  0::bigint,'the protected Trial attendance does not create a replacement adjustment');


insert into public.tutor_logs_staff_attendance(tutor_log_id,staff_id,attended,type,was_trial)
values ('a5320000-0000-4000-8000-000000000128','a5320000-0000-4000-8000-000000000001',true,'MAIN_TUTOR',false);
select throws_ok($$select pg_temp.propose('staff replacement attendance','log_admin_staff_absence',
  '00000000-0000-0000-0000-000000000010',jsonb_build_object('operations',jsonb_build_array(jsonb_build_object(
    'action','swap','replacement_staff_id','a5320000-0000-4000-8000-000000000001',
    'original_sessions_staff_id',(select id from public.sessions_staff where session_id='a5320000-0000-4000-8000-000000000126'
      and staff_id='00000000-0000-0000-0000-000000000010')))))$$,
  'PT422','The replacement has recorded attendance or pay inputs. Review Staff in Session Details at /sessions/a5320000-0000-4000-8000-000000000126.',
  'replacement attendance uses the established Session handoff before any swap');
select is((select count(*) from public.sessions_staff where session_id='a5320000-0000-4000-8000-000000000126'
  and staff_id='a5320000-0000-4000-8000-000000000001'),0::bigint,'the protected replacement stays unassigned');

insert into public.sessions(id,type,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000129','CHECK_IN',now()+interval '90 days',now()+interval '90 days 1 hour','ACTIVE');
select ok(pg_temp.propose('check-in timing','change_admin_session','a5320000-0000-4000-8000-000000000129',
  jsonb_build_object('session',jsonb_build_object('end_at',now()+interval '90 days 90 minutes'),
    'send_automated_texts',false)) is not null,'an eligible Check-in timing edit can be reviewed');
select is(pg_temp.decide('check-in timing'),'applied','the eligible Check-in timing edit can be approved');
select is((select type from public.sessions where id='a5320000-0000-4000-8000-000000000129'),
  'CHECK_IN'::public.session_type,'the omitted Check-in type is preserved');

insert into public.sessions(id,type,subject_id,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000130','DRAFTING',subject_id,
  now()+interval '90 days',now()+interval '90 days 1 hour','ACTIVE'
from public.classes where id='20000000-0000-0000-0000-000000000001';
insert into public.sessions_students(id,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000131','a5320000-0000-4000-8000-000000000130','10000000-0000-0000-0000-000000000010');
select ok(pg_temp.propose('remove priced assignment','remove_admin_session_student','a5320000-0000-4000-8000-000000000130',
  '{"person_id":"10000000-0000-0000-0000-000000000010"}') is not null,'review removing the unbilled Session assignment');
select ok(jsonb_typeof(domain_review->'removedPriceBasis')='object','removal shows the charge estimate from the reviewed rate')
from public.admin_agent_write_proposals where thread_id=md5('remove priced assignment')::uuid;
select is(pg_temp.decide('remove priced assignment'),'applied','the reviewed future eligibility is removed');
select is(domain_result->>'billing','Saved. Removed the Student assignment and its future billing eligibility. Zero invoice adjustments.',
  'the saved removal receipt records its actual future billing effect')
from public.admin_agent_write_proposals where thread_id=md5('remove priced assignment')::uuid;
select ok(pg_temp.propose('add future priced assignment','add_admin_session_student','a5320000-0000-4000-8000-000000000130',
  '{"person_id":"10000000-0000-0000-0000-000000000010"}') is not null,'review a fresh, eligible future Student placement');
select is(pg_temp.decide('add future priced assignment'),'applied','apply the reviewed future Student placement');
select is(domain_result->>'billing','Saved. This assignment is eligible for future billing.',
  'the saved addition receipt records future eligibility beyond the approval preview')
from public.admin_agent_write_proposals where thread_id=md5('add future priced assignment')::uuid;
select is((select count(*) from public.invoice_items where sessions_students_id='a5320000-0000-4000-8000-000000000131'),
  0::bigint,'removing estimated future billing creates no invoice line');

reset role;
insert into public.sessions(id,type,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000132','ADMIN_MEETING',now()-interval '91 days',now()-interval '91 days'+interval '1 hour','ACTIVE');
insert into public.sessions_staff(id,session_id,staff_id,type)
values ('a5320000-0000-4000-8000-000000000133','a5320000-0000-4000-8000-000000000132','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
set local role authenticated;
select public.retire_business_record('session','a5320000-0000-4000-8000-000000000132');
select is(public.log_staff_absences(
  '[{"staff_id":"00000000-0000-0000-0000-000000000010","original_sessions_staff_id":"A5320000-0000-4000-8000-000000000133","action":"log"}]',
  '00000000-0000-0000-0000-000000000001')->>'success','false','native UUID resolution rejects the retired occurrence');
select is((select planned_absence from public.sessions_staff where id='a5320000-0000-4000-8000-000000000133'),
  false,'the native refusal leaves attendance unchanged');

reset role;
insert into public.notes_documents(id,title,content,created_by)
select md5('dev532-large-search-document-'||i)::uuid,
  case when i=170 then 'Fictional exact attendance replacement' when i=172 then 'Start of term'
    else 'A generic attendance policy '||i end,
  '{"type":"doc","content":[]}'::jsonb,'00000000-0000-0000-0000-000000000001'::uuid
from generate_series(1,172) i;
insert into public.workspace_skill_revisions(id,document_id,document_revision,title,description,content,approved_by,revoked_at)
select md5('dev532-large-search-skill-'||i)::uuid,d.id,1,d.title,
  case when i=172 then 'Fictional term opening procedure' else 'Fictional published attendance procedure' end,d.content,
  '00000000-0000-0000-0000-000000000001'::uuid,case when i=171 then now() end
from generate_series(1,172) i join public.notes_documents d on d.id=md5('dev532-large-search-document-'||i)::uuid;
insert into public.notes_documents(id,title,content,created_by)
values (md5('dev532-unrelated-staff-skill-doc')::uuid,'Staff Lunch',
  '{"type":"doc","content":[]}','00000000-0000-0000-0000-000000000001');
insert into public.workspace_skill_revisions(id,document_id,document_revision,title,description,content,approved_by)
select md5('dev532-unrelated-staff-skill')::uuid,id,1,title,'Kitchen and lunch break procedure',content,created_by
from public.notes_documents where id=md5('dev532-unrelated-staff-skill-doc')::uuid;
insert into public.notes_documents(id,title,content,created_by)
values (md5('dev532-staff-absence-skill-doc')::uuid,'Staff Absence Workflow',
  '{"type":"doc","content":[]}','00000000-0000-0000-0000-000000000001');
insert into public.workspace_skill_revisions(id,document_id,document_revision,title,description,content,approved_by)
select md5('dev532-staff-absence-skill')::uuid,id,1,title,'Handling sickness and roster coverage',content,created_by
from public.notes_documents where id=md5('dev532-staff-absence-skill-doc')::uuid;
set local role authenticated;
select is((select id from public.search_admin_agent_published_skills(array['attendance','Fictional exact attendance replacement'],0) limit 1),
  md5('dev532-large-search-skill-170')::uuid,'the matching procedure ranks first ahead of 169 generic results');
select is((select count(*) from public.search_admin_agent_published_skills(array['attendance'],0)),
  21::bigint,'manual discovery retains bounded result pages for a relevant single-word search');
select is((select count(*) from public.search_admin_agent_published_skills(array['attendance','replacement'],0)),
  1::bigint,'multiword discovery requires all relevant words in title and description');
select is((select count(*) from public.search_admin_agent_published_skills(array['Staff absence'],0)
  where id=md5('dev532-unrelated-staff-skill')::uuid),0::bigint,'one overlapping word cannot surface an unrelated published procedure');
select is((select id from public.search_admin_agent_published_skills(array['Staff absence','tutor leave'],0) limit 1),
  md5('dev532-staff-absence-skill')::uuid,'matching a complete phrase suffices when alternative wording is absent');
select is((select count(*) from public.search_admin_agent_published_skills(array['Staff absence','tutor leave'],0)
  where id=md5('dev532-unrelated-staff-skill')::uuid),0::bigint,'alternative wording still rejects unrelated partial matches');
select is((select count(*) from public.search_admin_agent_published_skills(array['generic attendance policy 171'],0)
  where id=md5('dev532-large-search-skill-171')::uuid),0::bigint,'ranked discovery cannot surface a revoked revision');
select is((select count(*) from public.search_admin_agent_published_skills(array['art'],0)
  where id=md5('dev532-large-search-skill-172')::uuid),0::bigint,'an unrelated substring does not expose another procedure');
select is((select id from public.search_admin_agent_published_skills(array['Start of term'],0) limit 1),
  md5('dev532-large-search-skill-172')::uuid,'an exact relevant title remains discoverable');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*) from public.search_admin_agent_published_skills(array['attendance'],0)),
  0::bigint,'ranked discovery still enforces the existing Files read policy');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
reset role;
insert into public.sessions(id,type,subject_id,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000140'::uuid,'DRAFTING'::public.session_type,subject_id,
  now()+interval '200 days',now()+interval '200 days 1 hour','ACTIVE'
from public.classes where id='20000000-0000-0000-0000-000000000001';
insert into public.sessions_students(id,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000141','a5320000-0000-4000-8000-000000000140','10000000-0000-0000-0000-000000000010');
select public.enqueue_session_billing_adjustment('a5320000-0000-4000-8000-000000000141',
  '00000000-0000-0000-0000-000000000001','late_enrolment','Fictional queued charge');
set local role authenticated;
select ok(pg_temp.propose('waive queued unbilled charge','log_admin_student_absence','10000000-0000-0000-0000-000000000010',
  '{"notice":"extended","reasonCategory":"approved_absence","operations":[
    {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000141","billing_treatment":"credit"}]}') is not null,
  'review waiver of the existing fictional queued charge');
select is(domain_review#>>'{affectedSessions,0,originalBilling,queueEffect}',
  'Supersede the pending billing adjustments for the original assignment','display the existing queue effect separately')
from public.admin_agent_write_proposals where thread_id=md5('waive queued unbilled charge')::uuid;
select is(pg_temp.decide('waive queued unbilled charge'),'applied','the existing absence command applies the reviewed waiver');
select ok(domain_result->'supersededBillingAdjustmentIds' ? a.id::text
  and not (domain_result->'billingAdjustmentIds' ? a.id::text),
  'the saved receipt names the superseded adjustment without requesting dispatch')
from public.admin_agent_write_proposals p cross join public.session_billing_adjustments a
where p.thread_id=md5('waive queued unbilled charge')::uuid and a.sessions_students_id='a5320000-0000-4000-8000-000000000141';
select is((select status::text from public.session_billing_adjustments where sessions_students_id='a5320000-0000-4000-8000-000000000141'),
  'superseded','the ordinary billing command supersedes the waived undelivered charge');

reset role;
insert into public.sessions(id,type,class_id,subject_id,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000143'::uuid,'DRAFTING'::public.session_type,null::uuid,subject_id,
  now()+interval '205 days',now()+interval '205 days 1 hour','ACTIVE'
from public.classes where id='a5320000-0000-4000-8000-000000000095'
union all
select 'a5320000-0000-4000-8000-000000000146','CLASS',id,subject_id,
  now()+interval '210 days',now()+interval '210 days 1 hour','ACTIVE'
from public.classes where id='a5320000-0000-4000-8000-000000000095';
delete from public.sessions_students where session_id='a5320000-0000-4000-8000-000000000130'
  and student_id='10000000-0000-0000-0000-000000000010';
insert into public.sessions_students(id,session_id,student_id,planned_absence,absence_billing_treatment)
values ('a5320000-0000-4000-8000-000000000144','a5320000-0000-4000-8000-000000000143','10000000-0000-0000-0000-000000000010',false,null),
       ('a5320000-0000-4000-8000-000000000142','a5320000-0000-4000-8000-000000000130','10000000-0000-0000-0000-000000000010',true,'credit');
insert into public.invoice_items(id,invoice_id,sessions_students_id,stripe_invoice_item_id,amount_cents,
  description,is_subsidy,is_fee,line_kind,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000145','a5320000-0000-4000-8000-000000000006',
  'a5320000-0000-4000-8000-000000000142','ii_dev532_detached_fiction',7000,
  'Fictional detached replacement',false,false,'session_charge','a5320000-0000-4000-8000-000000000130',
  '10000000-0000-0000-0000-000000000010');
insert into public.domain_events(event_name,subject_type,subject_id,payload)
values ('session.student_absence_billing_decided','session','a5320000-0000-4000-8000-000000000143',jsonb_build_object(
  'assignment_id','a5320000-0000-4000-8000-000000000144','billing_adjustment_ids',jsonb_build_array(
    public.enqueue_session_billing_adjustment('a5320000-0000-4000-8000-000000000142',
      '00000000-0000-0000-0000-000000000001','admin_discretion','Fictional previous replacement credit'))));
set local role authenticated;
select throws_ok($$select pg_temp.propose('detach credit awaiting settlement','log_admin_student_absence','10000000-0000-0000-0000-000000000010',
  '{"notice":"extended","reasonCategory":"approved_absence","operations":[
    {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000144","billing_treatment":"credit",
     "target_session_id":"a5320000-0000-4000-8000-000000000146"}]}')$$,
  'PT422','A previous replacement credit must settle before booking another paid replacement. Review Session Details at /sessions/a5320000-0000-4000-8000-000000000143.',
  'the existing pending credit on the detached replacement is surfaced before approval');
select is((select count(*) from public.sessions_students where session_id='a5320000-0000-4000-8000-000000000146'),
  0::bigint,'the pending former credit handoff creates no new Session assignment');

reset role;
insert into public.classes(id,subject_id,day_of_week,start_time,end_time,status,session_type,session_start_date,session_end_date)
select 'a5320000-0000-4000-8000-000000000150',subject_id,1,'10:00','11:00','ACTIVE','CLASS',current_date-1,current_date+2
from public.classes where id='20000000-0000-0000-0000-000000000001';
insert into public.staff(id,first_name,last_name,role,status)
values ('a5320000-0000-4000-8000-000000000153','Fictional','Same-day Add','TUTOR','ACTIVE'),
       ('a5320000-0000-4000-8000-000000000154','Fictional','Same-day End','TUTOR','ACTIVE'),
       ('a5320000-0000-4000-8000-000000000155','Fictional','Search Future End','TUTOR','ACTIVE');
insert into public.sessions(id,type,class_id,subject_id,start_at,end_at,status)
select fixture.id,'CLASS',c.id,c.subject_id,fixture.start_at,fixture.end_at,'ACTIVE'
from public.classes c cross join (values
  ('a5320000-0000-4000-8000-000000000151'::uuid,
    least(now()-interval '2 microseconds',greatest(now()-interval '2 hours', date_trunc('day',now(),'Australia/Adelaide'))),
    now()-interval '1 microsecond'),
  ('a5320000-0000-4000-8000-000000000152',now()+interval '2 hours',now()+interval '3 hours')
) fixture(id,start_at,end_at)
where c.id='a5320000-0000-4000-8000-000000000150';
insert into public.classes_staff(id,class_id,staff_id,assigned_at,unassigned_at,assigned_by)
values ('a5320000-0000-4000-8000-000000000156','a5320000-0000-4000-8000-000000000150',
    'a5320000-0000-4000-8000-000000000154',now()-interval '1 day',null,'00000000-0000-0000-0000-000000000001'),
  ('a5320000-0000-4000-8000-000000000157','a5320000-0000-4000-8000-000000000150',
    'a5320000-0000-4000-8000-000000000155',now()-interval '1 day',now()+interval '1 day','00000000-0000-0000-0000-000000000001');
set local role authenticated;
select is(public.search_classes_admin(p_staff_ids=>array['a5320000-0000-4000-8000-000000000155'::uuid])->>'total',
  '1','Class search retains Staff with a future effective end');
select is(public.search_classes_admin(p_staff_ids=>array['a5320000-0000-4000-8000-000000000155'::uuid])#>>
  '{classStaff,a5320000-0000-4000-8000-000000000150,1,id}',
  'a5320000-0000-4000-8000-000000000155','Class relationship payload also retains the future-ended Staff member');
select is((select public.search_staff_admin(p_search=>'Search Future End',p_subject_ids=>array[c.subject_id])->>'total'
  from public.classes c where c.id='a5320000-0000-4000-8000-000000000150'),
  '1','Staff subject search includes coverage until the scheduled end');
select is(public.search_staff_admin(p_search=>'Search Future End')#>>
  '{staffClasses,a5320000-0000-4000-8000-000000000155,0,id}',
  'a5320000-0000-4000-8000-000000000150','Staff directory shows current coverage with a scheduled end');

select ok(pg_temp.propose('today Staff add','add_admin_class_staff','a5320000-0000-4000-8000-000000000150',
  jsonb_build_object('staff_id','a5320000-0000-4000-8000-000000000153','effective_date',(now() at time zone 'Australia/Adelaide')::date)) is not null,
  'review Staff coverage starting now instead of the elapsed start of today');
select is(jsonb_array_length(domain_review->'affectedSessions'),1,'only the upcoming occurrence appears in the Staff addition review')
from public.admin_agent_write_proposals where thread_id=md5('today Staff add')::uuid;
select is(pg_temp.decide('today Staff add'),'applied','save same-day Staff coverage at the approval instant');
select is((select session_id from public.sessions_staff where staff_id='a5320000-0000-4000-8000-000000000153'),
  'a5320000-0000-4000-8000-000000000152'::uuid,'the elapsed Session does not gain staffing');
select ok(pg_temp.propose('today Staff end','remove_admin_class_staff','a5320000-0000-4000-8000-000000000150',
  jsonb_build_object('staff_id','a5320000-0000-4000-8000-000000000154','effective_date',(now() at time zone 'Australia/Adelaide')::date)) is not null,
  'review ending Staff coverage from approval instead of midnight');
select is(jsonb_array_length(domain_review->'affectedSessions'),1,'only the upcoming occurrence appears in the Staff removal review')
from public.admin_agent_write_proposals where thread_id=md5('today Staff end')::uuid;
select is(pg_temp.decide('today Staff end'),'applied','save same-day Staff end using the native propagation');
select is((select session_id from public.sessions_staff where staff_id='a5320000-0000-4000-8000-000000000154'),
  'a5320000-0000-4000-8000-000000000151'::uuid,'the elapsed Session keeps its historical staffing');
update public.classes_staff set unassigned_at=now() where id='a5320000-0000-4000-8000-000000000157';
select is(public.search_classes_admin(p_staff_ids=>array['a5320000-0000-4000-8000-000000000155'::uuid])->>'total',
  '0','the scheduled Staff assignment leaves Class search at its effective end');
select is((select jsonb_array_length(public.search_staff_admin(p_search=>'Search Future End',
  p_subject_ids=>array[c.subject_id])->'staff') from public.classes c where c.id='a5320000-0000-4000-8000-000000000150'),
  0,'the Staff subject filter removes an expired assignment at the exact end');
select is(public.search_staff_admin(p_search=>'Search Future End')#>
  '{staffClasses,a5320000-0000-4000-8000-000000000155}',
  '[]'::jsonb,'the Staff relationship payload removes expired coverage at the boundary');
reset role;
insert into public.classes_staff(id,class_id,staff_id,assigned_at)
values ('a5320000-0000-4000-8000-000000000996','a5320000-0000-4000-8000-000000000150',
  'a5320000-0000-4000-8000-000000000155',now()+interval '1 day');
-- Exercise Class-derived search independently of the native Subject link.
delete from public.staff_subjects where staff_id='a5320000-0000-4000-8000-000000000155';
set local role authenticated;
select is((select jsonb_array_length(public.search_staff_admin(p_search=>'Search Future End',
  p_subject_ids=>array[c.subject_id])->'staff') from public.classes c where c.id='a5320000-0000-4000-8000-000000000150'),
  0,'future opened coverage does not qualify for Staff subject search');
select is(public.search_staff_admin(p_search=>'Search Future End')#>
  '{staffClasses,a5320000-0000-4000-8000-000000000155}','[]'::jsonb,
  'future coverage is absent from the Staff directory relationship payload');



reset role;
insert into public.classes_staff(id,class_id,staff_id,assigned_at,unassigned_at,assigned_by)
values ('a5320000-0000-4000-8000-000000000166','a5320000-0000-4000-8000-000000000150',
  '00000000-0000-0000-0000-000000000010',now()-interval '1 day',now()+interval '1 day','00000000-0000-0000-0000-000000000001');
create temp table scheduled_staff_before as
select
  (select array_agg(a.id order by a.id) from public.sessions_staff a join public.sessions s on s.id=a.session_id
    where a.staff_id='00000000-0000-0000-0000-000000000010' and s.class_id='a5320000-0000-4000-8000-000000000150') coverage,
  (select count(*) from public.session_billing_adjustments a join public.sessions_students ss on ss.id=a.sessions_students_id
    join public.sessions s on s.id=ss.session_id where s.class_id='a5320000-0000-4000-8000-000000000150') adjustments;
grant select on scheduled_staff_before to authenticated;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*) from public.vtutor_class_detail where class_id='a5320000-0000-4000-8000-000000000150'),
  1::bigint,'the Tutor can see the Class while their scheduled end is still future');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select pg_temp.propose('held Staff end change','remove_admin_class_staff','a5320000-0000-4000-8000-000000000150',
  jsonb_build_object('staff_id','00000000-0000-0000-0000-000000000010','effective_date',(now() at time zone 'Australia/Adelaide')::date+2))$$,
  'PT422',null,'a different end remains held before proposal');
select is((select unassigned_at from public.classes_staff where id='a5320000-0000-4000-8000-000000000166'),
  now()+interval '1 day','the held correction leaves the scheduled end unchanged');
select is((select array_agg(a.id order by a.id) from public.sessions_staff a join public.sessions s on s.id=a.session_id
  where a.staff_id='00000000-0000-0000-0000-000000000010' and s.class_id='a5320000-0000-4000-8000-000000000150'),
  (select coverage from scheduled_staff_before),'the held correction leaves the exact Session staffing rows unchanged');
select is((select count(*) from public.session_billing_adjustments a join public.sessions_students ss on ss.id=a.sessions_students_id
  join public.sessions s on s.id=ss.session_id where s.class_id='a5320000-0000-4000-8000-000000000150'),
  (select adjustments from scheduled_staff_before),'the held correction creates no billing change');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}';
select is((select count(*) from public.vtutor_class_detail where class_id='a5320000-0000-4000-8000-000000000150'),
  1::bigint,'the held correction preserves current Tutor access');

reset role;
insert into public.subjects(id,name)
values ('a5320000-0000-4000-8000-000000000167','Fictional date-bound Course');
insert into public.classes(id,subject_id,day_of_week,start_time,end_time,status,session_type,session_start_date,session_end_date)
values ('a5320000-0000-4000-8000-000000000160',
  'a5320000-0000-4000-8000-000000000167',1,'10:00','11:00','ACTIVE','CLASS',current_date-1,current_date+2);
insert into public.classes_students(id,class_id,student_id,enrolled_at,unenrolled_at,enrolled_by)
values ('a5320000-0000-4000-8000-000000000161','a5320000-0000-4000-8000-000000000160',
  '10000000-0000-0000-0000-000000000001',now()+interval '1 day',null,'00000000-0000-0000-0000-000000000001'),
 ('a5320000-0000-4000-8000-000000000162','a5320000-0000-4000-8000-000000000160',
  '10000000-0000-0000-0000-000000000002',now()-interval '1 day',now()+interval '1 day','00000000-0000-0000-0000-000000000001');
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*) from public.vstudent_class_detail where class_id='a5320000-0000-4000-8000-000000000160'),
  0::bigint,'the Student cannot view Class Details before the effective start');
select is((select count(*) from public.vstudent_classes where class_id='a5320000-0000-4000-8000-000000000160'),
  0::bigint,'future Class membership does not appear before its effective start');
select is((select count(*) from public.vstudent_online_subject_access where subject_id='a5320000-0000-4000-8000-000000000167'),
  0::bigint,'A future Class grants no Subject resources before its effective start');
set local request.jwt.claims = '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*) from public.vstudent_class_detail where class_id='a5320000-0000-4000-8000-000000000160'),
  1::bigint,'the other Student retains Class Details until their scheduled end');
select is((select enrollment_status from public.vstudent_classes where class_id='a5320000-0000-4000-8000-000000000160'),
  'ACTIVE','a future end preserves the current Class listing');
select is((select count(*) from public.vstudent_online_subject_access where subject_id='a5320000-0000-4000-8000-000000000167'),
  1::bigint,'Subject resource access remains through a scheduled end');
select is((select json_array_length(students) from public.vstudent_class_detail where class_id='a5320000-0000-4000-8000-000000000160'),
  1,'the visible peer roster excludes a Student before their start');
reset role;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
update public.classes_students set enrolled_at=now()
where id='a5320000-0000-4000-8000-000000000161';
update public.classes_students set unenrolled_at=now()
where id='a5320000-0000-4000-8000-000000000162';
set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*) from public.vstudent_class_detail where class_id='a5320000-0000-4000-8000-000000000160'),
  1::bigint,'the Student gains Class Detail access at the effective start');
select is((select count(*) from public.vstudent_online_subject_access where subject_id='a5320000-0000-4000-8000-000000000167'),
  1::bigint,'Subject resources become visible at the effective start');
select is((select json_array_length(students) from public.vstudent_class_detail where class_id='a5320000-0000-4000-8000-000000000160'),
  1,'the visible roster excludes the other Student at their effective end');
set local request.jwt.claims = '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}';
select is((select count(*) from public.vstudent_class_detail where class_id='a5320000-0000-4000-8000-000000000160'),
  0::bigint,'the Student loses Class Detail access at their effective end');
select is((select count(*) from public.vstudent_online_subject_access where subject_id='a5320000-0000-4000-8000-000000000167'),
  0::bigint,'The prior Class no longer grants Subject resources at the effective end');
select is((select enrollment_status from public.vstudent_classes where class_id='a5320000-0000-4000-8000-000000000160'),
  'INACTIVE','the prior Class remains historical at the effective end');

reset role;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
insert into public.students(id,first_name,last_name,status,phone)
values ('a5320000-0000-4000-8000-000000000163','Fictional','Draft Recipient','ACTIVE','+61491570198');
insert into public.conversations(id,contact_id,owned_number_id,status)
select 'a5320000-0000-4000-8000-000000000164',c.id,sender.id,'OPEN'
from public.contacts c cross join lateral (select id from public.owned_numbers where provider='TWILIO' order by id limit 1) sender
where c.student_id='a5320000-0000-4000-8000-000000000163';
create temp table draft_recipient_fixture as
select jsonb_build_object('contactId',contact_id,'studentId','a5320000-0000-4000-8000-000000000163','parentId',null,'staffId',null) recipient,
  jsonb_build_object('conversation_id',conversation.id,'body','Owned fictional draft queue fixture','to_number_e164','+61491570198',
    'sender_route',jsonb_build_object('provider',sender.provider,'address',
      case when sender.sender_type='ALPHANUMERIC' then sender.alphanumeric_sender_id else sender.phone_e164 end)) message
from public.conversations conversation join public.owned_numbers sender on sender.id=conversation.owned_number_id
where conversation.id='a5320000-0000-4000-8000-000000000164';
grant select on draft_recipient_fixture to authenticated;
set local role authenticated;
select is((select public.queue_admin_agent_draft_text(recipient,message,'00000000-0000-0000-0000-000000000001',
  p_message_id:='a5320000-0000-4000-8000-000000000176',
  p_attachments:='[{"storage_url":"messages-media/fictional.pdf","filename":"fictional.pdf","mime_type":"application/pdf","size_bytes":11}]')
  from draft_recipient_fixture),'a5320000-0000-4000-8000-000000000176'::uuid,
  'the native queue confirms a draft whose recipient still matches');
select is((select public.queue_admin_agent_draft_text(recipient,message,'00000000-0000-0000-0000-000000000001',
  p_message_id:='a5320000-0000-4000-8000-000000000176',
  p_attachments:='[{"storage_url":"messages-media/fictional.pdf","filename":"fictional.pdf","mime_type":"application/pdf","size_bytes":11}]')
  from draft_recipient_fixture),'a5320000-0000-4000-8000-000000000176'::uuid,
  'replaying a lost response returns the original message ID');
select is((select count(*) from public.message_attachments where message_id='a5320000-0000-4000-8000-000000000176'),
  1::bigint,'an exact replay leaves one attachment');
select throws_ok($$select public.queue_admin_agent_draft_text(recipient,message,'00000000-0000-0000-0000-000000000001',
  p_message_id:='a5320000-0000-4000-8000-000000000176') from draft_recipient_fixture$$,
  '23505','This message request was already used for a different text.','the original receipt cannot be used for a different attachment set');
select is(public.stop_admin_agent_text_retry('00000000-0000-0000-0000-000000000001',
  'a5320000-0000-4000-8000-000000000164',
  array['a5320000-0000-4000-8000-000000000176','a5320000-0000-4000-8000-000000000952']::uuid[]),
  array['a5320000-0000-4000-8000-000000000176']::uuid[],
  'stopping a retry returns the saved original following a lost confirmation');
select is(public.stop_admin_agent_text_retry('00000000-0000-0000-0000-000000000001',
  'a5320000-0000-4000-8000-000000000164',
  array['a5320000-0000-4000-8000-000000000176','a5320000-0000-4000-8000-000000000952']::uuid[]),
  array['a5320000-0000-4000-8000-000000000176']::uuid[],
  'stopping the same retry returns its durable original again');
select throws_ok($$select public.queue_admin_agent_draft_text(recipient,message,'00000000-0000-0000-0000-000000000001',
  p_message_id:='a5320000-0000-4000-8000-000000000952') from draft_recipient_fixture$$,
  'PT410','This send request was stopped.','a late request cannot queue the stopped link copy');
select is((select count(*) from public.messages where id in
  ('a5320000-0000-4000-8000-000000000176','a5320000-0000-4000-8000-000000000952')),
  1::bigint,'stopping leaves exactly the already-saved message');
select throws_ok($$select public.stop_admin_agent_text_retry('00000000-0000-0000-0000-000000000002',
  'a5320000-0000-4000-8000-000000000164', array['a5320000-0000-4000-8000-000000000176']::uuid[])$$,
  '42501','Active AdminWeb Staff required','another operator cannot stop the saved original');
select throws_ok($$select public.stop_admin_agent_text_retry('00000000-0000-0000-0000-000000000001',
  'a5320000-0000-4000-8000-000000000165',array['a5320000-0000-4000-8000-000000000176']::uuid[])$$,
  '23505','This message request was already used for a different text.','a contradictory conversation cannot recover the receipt');
select throws_ok($$select public.queue_admin_agent_draft_text(recipient,message,'00000000-0000-0000-0000-000000000002')
  from draft_recipient_fixture$$,'42501','Active AdminWeb Staff required','a different actor cannot submit the reviewed draft');
select is((select public.queue_admin_agent_draft_text(recipient,message,'00000000-0000-0000-0000-000000000001',
    now()+interval '1 day','a5320000-0000-4000-8000-000000000168') from draft_recipient_fixture),
  'a5320000-0000-4000-8000-000000000168'::uuid,'the reviewed contact identity persists on a scheduled draft');
select is((select admin_agent_draft_recipient->>'studentId' from public.messages
  where id='a5320000-0000-4000-8000-000000000168'),'a5320000-0000-4000-8000-000000000163',
  'the scheduled text stores its exact linked Student');
update public.messages set scheduled_at=now()-interval '1 day' where id='a5320000-0000-4000-8000-000000000168';
select is((select public.queue_admin_agent_draft_text(recipient,message,'00000000-0000-0000-0000-000000000001',
    now()-interval '1 day','a5320000-0000-4000-8000-000000000168') from draft_recipient_fixture),
  'a5320000-0000-4000-8000-000000000168'::uuid,'recover the saved schedule after the delivery time has elapsed');
update public.conversations set status='CLOSED' where id='a5320000-0000-4000-8000-000000000164';
select throws_ok($$select public.queue_admin_agent_draft_text(recipient,message,'00000000-0000-0000-0000-000000000001')
    from draft_recipient_fixture$$,'PT409','The recipient changed. Ask Alti Agent to prepare a fresh draft.',
  'native Send refuses a newly closed exact conversation');
select is((select public.queue_admin_agent_draft_text(recipient,message,'00000000-0000-0000-0000-000000000001',
    now()-interval '1 day','a5320000-0000-4000-8000-000000000168',p_recover_only:=true) from draft_recipient_fixture),
  'a5320000-0000-4000-8000-000000000168'::uuid,'a committed receipt still recovers after the conversation closes');
update public.conversations set status='OPEN' where id='a5320000-0000-4000-8000-000000000164';
reset role;
create temp table original_agent_sender as select sender.*
from public.owned_numbers sender join public.conversations c on c.owned_number_id=sender.id
where c.id='a5320000-0000-4000-8000-000000000164';
update public.owned_numbers set
  phone_e164=case when sender_type is distinct from 'ALPHANUMERIC' then '+61491570195' else phone_e164 end,
  alphanumeric_sender_id=case when sender_type='ALPHANUMERIC' then 'NEWALIAS' else alphanumeric_sender_id end
where id=(select id from original_agent_sender);
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select throws_ok($$select public.claim_automation_message_send('a5320000-0000-4000-8000-000000000176','+61491570198')$$,
  'PT409','The reviewed recipient changed or opted out. Review the recipient before sending.',
  'Twilio refuses a changed address under the same reviewed sender ID');
reset role;
update public.owned_numbers sender set phone_e164=fixture.phone_e164,alphanumeric_sender_id=fixture.alphanumeric_sender_id
from original_agent_sender fixture where sender.id=fixture.id;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
insert into public.messages(conversation_id,direction,body,status,to_number_e164,from_number_e164)
values ('a5320000-0000-4000-8000-000000000164','INBOUND','Fictional unread text','RECEIVED','+61491570007','+61491570198');
update public.conversations set assigned_staff_id='00000000-0000-0000-0000-000000000001'
where id='a5320000-0000-4000-8000-000000000164';
select is(public.claim_automation_message_send('a5320000-0000-4000-8000-000000000176','+61491570198')->>'dispatch',
  'true','one Twilio dispatch receives the confirmed immediate message');
select is(public.claim_automation_message_send('a5320000-0000-4000-8000-000000000176','+61491570198')->>'dispatch',
  'false','a repeated Twilio dispatch cannot send it again');
select is(public.record_admin_agent_sms_status(
  'a5320000-0000-4000-8000-000000000168','SMearly','DELIVERED'),false,
  'an unclaimed scheduled draft cannot acquire a SID from a callback');
update public.messages set status='AMBIGUOUS' where id='a5320000-0000-4000-8000-000000000176';
select is(public.record_admin_agent_sms_status(
  'a5320000-0000-4000-8000-000000000176','SMaccepted','DELIVERED'),true,
  'a signed delivery callback can correlate a claimed Agent text after the acknowledgement was lost');
select is((select assigned_staff_id from public.conversations where id='a5320000-0000-4000-8000-000000000164'),
  null::uuid,'first confirmed status clears the assignment reviewed by the send');
delete from public.conversation_reads where conversation_id='a5320000-0000-4000-8000-000000000164';
update public.conversations set assigned_staff_id='00000000-0000-0000-0000-000000000001'
where id='a5320000-0000-4000-8000-000000000164';
select is(public.record_admin_agent_sms_status(
  'a5320000-0000-4000-8000-000000000176','SMaccepted','SENDING'),true,
  'a late acknowledgement for the same provider SID is idempotent');
select is(public.record_admin_agent_sms_status(
  'a5320000-0000-4000-8000-000000000176','SMdifferent','DELIVERED'),false,
  'another provider SID cannot rewrite the recorded Agent attempt');
select is((select status from public.messages where id='a5320000-0000-4000-8000-000000000176'),
  'DELIVERED','acknowledgement replay cannot move the confirmed delivery backwards');
select is((select assigned_staff_id from public.conversations where id='a5320000-0000-4000-8000-000000000164'),
  '00000000-0000-0000-0000-000000000001'::uuid,'a repeated acknowledgement preserves the later assignment');
insert into public.messages(id,conversation_id,direction,body,status,to_number_e164,created_by_staff_id,admin_agent_draft_recipient)
select 'a5320000-0000-4000-8000-000000000955',conversation_id,direction,'Fictional second attempt','QUEUED',
  to_number_e164,created_by_staff_id,admin_agent_draft_recipient
from public.messages where id='a5320000-0000-4000-8000-000000000176';
select is(public.claim_automation_message_send('a5320000-0000-4000-8000-000000000955','+61491570198')->>'dispatch',
  'true','a new message claims its own original assignment revision');
update public.conversations set assigned_staff_id=NULL where id='a5320000-0000-4000-8000-000000000164';
update public.conversations set assigned_staff_id='00000000-0000-0000-0000-000000000001'
where id='a5320000-0000-4000-8000-000000000164';
update public.messages set status='AMBIGUOUS' where id='a5320000-0000-4000-8000-000000000955';
select is(public.record_admin_agent_sms_status(
  'a5320000-0000-4000-8000-000000000955','SMnewaccepted','DELIVERED'),true,
  'a delayed first signed acknowledgement still records the delivery');
select is((select assigned_staff_id from public.conversations where id='a5320000-0000-4000-8000-000000000164'),
  '00000000-0000-0000-0000-000000000001'::uuid,'the delayed acknowledgement preserves a newer assignment to the same person');
reset role;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
update public.students set phone='+61491570199' where id='a5320000-0000-4000-8000-000000000163';
set local role authenticated;
select throws_ok($$select public.queue_admin_agent_draft_text(recipient,message,'00000000-0000-0000-0000-000000000001') from draft_recipient_fixture$$,
  'PT409','The recipient changed. Ask Alti Agent to prepare a fresh draft.','the same old address cannot receive a draft after its owner detaches');
select is((select public.queue_admin_agent_draft_text(recipient,message,'00000000-0000-0000-0000-000000000001',
  now()-interval '1 day','a5320000-0000-4000-8000-000000000168',p_recover_only:=true) from draft_recipient_fixture),
  'a5320000-0000-4000-8000-000000000168'::uuid,'receive the committed receipt even after the reviewed recipient detached');
select throws_ok($$select public.queue_admin_agent_draft_text(recipient,message,'00000000-0000-0000-0000-000000000001',now()+interval '1 day') from draft_recipient_fixture$$,
  'PT409','The recipient changed. Ask Alti Agent to prepare a fresh draft.','the scheduler also rejects the previously linked recipient');
select is((select count(*) from public.messages where conversation_id='a5320000-0000-4000-8000-000000000164' and direction='OUTBOUND'),
  3::bigint,'the stale draft attempts add no queued or scheduled rows');
reset role;
update public.messages set status='SENDING',scheduled_at=now()-interval '1 second'
where id='a5320000-0000-4000-8000-000000000168';
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select throws_ok($$select public.claim_automation_message_send('a5320000-0000-4000-8000-000000000168','+61491570198')$$,
  'PT409','The reviewed recipient changed or opted out. Review the recipient before sending.',
  'Twilio dispatch rejects old linked identity even though the address still exists');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is((select count(*) from public.search_admin_agent_published_skills('{}',0)),0::bigint,
  'a skill search without meaningful terms exposes no procedure');

select ok(pg_temp.propose('review new phone before lead appears','change_admin_parent',
  (select result_id from public.admin_agent_write_proposals where thread_id=md5('parent create')::uuid),
  '{"profile":{"phone":"+61491570197"}}') is not null,'review the new phone with no existing Messages contact');
insert into public.contacts(id,phone_e164,contact_type)
values ('a5320000-0000-4000-8000-000000000169','+61491570197','LEAD');
select is(pg_temp.decide('review new phone before lead appears'),'failed','a new lead invalidates the old contact review');
select is((select parent_id from public.contacts where id='a5320000-0000-4000-8000-000000000169'),
  null::uuid,'the stale proposal does not claim the lead');
select ok(pg_temp.propose('review exact phone lead','change_admin_parent',
  (select result_id from public.admin_agent_write_proposals where thread_id=md5('parent create')::uuid),
  '{"profile":{"phone":"+61491570197"}}') is not null,'an explicit fresh review can link the known lead');
select is(domain_review#>>'{phoneContact,contactId}','a5320000-0000-4000-8000-000000000169',
  'the fresh review identifies the exact Messages contact whose history will be linked')
from public.admin_agent_write_proposals where thread_id=md5('review exact phone lead')::uuid;
select is(pg_temp.decide('review exact phone lead'),'applied','link only the reviewed lead contact');
select ok(pg_temp.propose('review phone before new Apple ID','change_admin_parent',
  (select result_id from public.admin_agent_write_proposals where thread_id=md5('parent create')::uuid),
  '{"profile":{"phone":"+61491570196"}}') is not null,'review the current linked contacts before the phone edit');
insert into public.contacts(id,email,parent_id,contact_type)
select 'a5320000-0000-4000-8000-000000000177','fictional.new.apple@example.test',result_id,'PARENT'
from public.admin_agent_write_proposals where thread_id=md5('parent create')::uuid;
select is(pg_temp.decide('review phone before new Apple ID'),'failed','a newly linked Apple ID makes the phone review stale');
select is((select parent_id from public.contacts where id='a5320000-0000-4000-8000-000000000177'),
  (select result_id from public.admin_agent_write_proposals where thread_id=md5('parent create')::uuid),
  'a stale phone review does not orphan the new Apple ID');

reset role;
insert into public.sessions(id,type,subject_id,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000170','DRAFTING','a5320000-0000-4000-8000-000000000167',
  now()+interval '22 days',now()+interval '22 days 1 hour','ACTIVE');
insert into public.sessions_staff(session_id,staff_id,type) values
 ('a5320000-0000-4000-8000-000000000170','00000000-0000-0000-0000-000000000010','MAIN_TUTOR'),
 ('a5320000-0000-4000-8000-000000000170','00000000-0000-0000-0000-000000000011','MAIN_TUTOR');
set local role authenticated;
select ok(pg_temp.propose('review remaining Session Staff','remove_admin_session_staff','a5320000-0000-4000-8000-000000000170',
  '{"person_id":"00000000-0000-0000-0000-000000000010"}') is not null,'review removal with another Staff member still assigned');
select is(jsonb_array_length(domain_review->'remainingStaffCoverage'),1,'the approval names the remaining Staff coverage')
from public.admin_agent_write_proposals where thread_id=md5('review remaining Session Staff')::uuid;
delete from public.sessions_staff where session_id='a5320000-0000-4000-8000-000000000170'
  and staff_id='00000000-0000-0000-0000-000000000011';
select is(pg_temp.decide('review remaining Session Staff'),'failed','removing the other Staff member invalidates the review');
select is((select staff_id from public.sessions_staff where session_id='a5320000-0000-4000-8000-000000000170'),
  '00000000-0000-0000-0000-000000000010'::uuid,'the stale review leaves the last Staff member assigned');

reset role;
insert into public.students(id,first_name,last_name,status) values
 ('a5320000-0000-4000-8000-000000000182','Fictional','Held Tutor Roster','ACTIVE');
insert into public.classes_staff(id,class_id,staff_id,assigned_at)
values ('a5320000-0000-4000-8000-000000000171','a5320000-0000-4000-8000-000000000054',
  '00000000-0000-0000-0000-000000000012',now()+interval '1 day');
set local role authenticated;
select throws_ok($$select pg_temp.propose('new slot under future Staff','change_admin_class','a5320000-0000-4000-8000-000000000054',(
  select jsonb_set(properties,'{schedule,custom_sessions}',(properties#>'{schedule,custom_sessions}') ||
    jsonb_build_array(jsonb_build_object('id','a5320000-0000-4000-8000-000000000172',
      'date',current_date+29,'start_time','15:00','end_time','16:00','room','Fictional private room')))
  from public.admin_agent_write_proposals where thread_id=md5('custom schedule')::uuid
))$$,'PT422',null,'a new slot cannot materialize Session access under a future staffing interval');
select is((select count(*) from public.sessions where class_id='a5320000-0000-4000-8000-000000000054'
  and (start_at at time zone 'Australia/Adelaide')::date=current_date+29),
  0::bigint,'a held timetable adds no occurrence or Session access');
select throws_ok($$select pg_temp.propose('add Student to a future Tutor Session','add_admin_session_student',(
  select s.id from public.sessions s join public.sessions_staff a on a.session_id=s.id
  where s.class_id='a5320000-0000-4000-8000-000000000054' and a.staff_id='00000000-0000-0000-0000-000000000012'
    and s.status='ACTIVE' and s.calendar_tombstone_until is null order by s.start_at limit 1
), '{"person_id":"a5320000-0000-4000-8000-000000000182"}')$$,
  'PT422','Adding this Student would expose their Session before scheduled Staff coverage starts. Review Class staffing at /classes/a5320000-0000-4000-8000-000000000054.',
  'a direct Student add holds the already propagated future Tutor access');
reset role;
update public.sessions set start_at=now()+interval '5 minutes',end_at=now()+interval '1 hour 5 minutes'
where id=(
  select s.id from public.sessions s join public.sessions_staff a on a.session_id=s.id
  where s.class_id='a5320000-0000-4000-8000-000000000054' and a.staff_id='00000000-0000-0000-0000-000000000012'
    and s.status='ACTIVE' and s.calendar_tombstone_until is null order by s.start_at limit 1
);
set local role authenticated;
select throws_ok($$select pg_temp.propose('add Student to a retimed future Tutor Session','add_admin_session_student',(
  select s.id from public.sessions s join public.sessions_staff a on a.session_id=s.id
  where s.class_id='a5320000-0000-4000-8000-000000000054' and a.staff_id='00000000-0000-0000-0000-000000000012'
    and s.status='ACTIVE' and s.calendar_tombstone_until is null order by s.start_at limit 1
), '{"person_id":"a5320000-0000-4000-8000-000000000182"}')$$,
  'PT422','Adding this Student would expose their Session before scheduled Staff coverage starts. Review Class staffing at /classes/a5320000-0000-4000-8000-000000000054.',
  'an earlier-retimed Session still has its legacy future Tutor grant');
reset role;
insert into public.classes(id,subject_id,day_of_week,start_time,end_time,status,session_type,session_start_date,session_end_date)
values ('a5320000-0000-4000-8000-000000000183','a5320000-0000-4000-8000-000000000167',1,'10:00','11:00',
  'ACTIVE','CLASS',current_date,current_date+40);
insert into public.sessions(id,class_id,type,subject_id,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000184','a5320000-0000-4000-8000-000000000183','CLASS',
  'a5320000-0000-4000-8000-000000000167',now()+interval '30 days',now()+interval '30 days 1 hour','ACTIVE');
insert into public.classes_staff(id,class_id,staff_id,assigned_at,unassigned_at)
values ('a5320000-0000-4000-8000-000000000185','a5320000-0000-4000-8000-000000000183',
  '00000000-0000-0000-0000-000000000012',now()+interval '1 day',now()+interval '2 days');
select is((select count(*) from public.sessions_staff where session_id='a5320000-0000-4000-8000-000000000184'),
  0::bigint,'finite Class coverage does not propagate to a Session after its end');
insert into public.sessions_staff(session_id,staff_id,type)
values ('a5320000-0000-4000-8000-000000000184','00000000-0000-0000-0000-000000000012','MAIN_TUTOR');
set local role authenticated;
select throws_ok($$select pg_temp.propose('enrol Student in future Tutor Class','enrol_admin_student',
  'a5320000-0000-4000-8000-000000000183',jsonb_build_object('student_id','a5320000-0000-4000-8000-000000000182',
    'effective_date',(select (start_at at time zone 'Australia/Adelaide')::date from public.sessions
      where id='a5320000-0000-4000-8000-000000000184')))$$,
  'PT422','Adding this Student would expose their Session before scheduled Staff coverage starts. Review Class staffing at /classes/a5320000-0000-4000-8000-000000000183.',
  'enrolment detects an already materialized Session grant beyond the end of a future interval');
select is((select count(*) from public.classes_students where class_id='a5320000-0000-4000-8000-000000000183'
  and student_id='a5320000-0000-4000-8000-000000000182'),0::bigint,'the held enrolment writes no membership');

reset role;
insert into public.classes_students(id,class_id,student_id,enrolled_at,enrolled_by)
values ('a5320000-0000-4000-8000-000000000173','a5320000-0000-4000-8000-000000000160',
  '10000000-0000-0000-0000-000000000010',now()-interval '1 day','00000000-0000-0000-0000-000000000001');
insert into public.sessions(id,type,class_id,subject_id,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000174','CLASS','a5320000-0000-4000-8000-000000000160',
  'a5320000-0000-4000-8000-000000000167',now()+interval '2 days',now()+interval '2 days 1 hour','ACTIVE');
insert into public.sessions_students(id,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000175','a5320000-0000-4000-8000-000000000174','10000000-0000-0000-0000-000000000010');
select public.enqueue_session_billing_adjustment('a5320000-0000-4000-8000-000000000175',
  '00000000-0000-0000-0000-000000000001','late_enrolment','Fictional enrolment-end queue');
set local role authenticated;
select ok(pg_temp.propose('end enrolment supersedes pending charge','unenrol_admin_student','a5320000-0000-4000-8000-000000000160',
  jsonb_build_object('student_id','10000000-0000-0000-0000-000000000010','enrolment_id','a5320000-0000-4000-8000-000000000173',
    'effective_date',(now() at time zone 'Australia/Adelaide')::date+1,'reason','Fictional fixture')) is not null,
  'review ending an enrolment with an existing queued charge');
select is(pg_temp.decide('end enrolment supersedes pending charge'),'applied','apply the reviewed enrolment end');
select ok(domain_result->'supersededBillingAdjustmentIds' ? a.id::text and not (domain_result->'billingAdjustmentIds' ? a.id::text)
  and a.status='superseded','save the superseded charge in the receipt without scheduling it again')
from public.admin_agent_write_proposals p cross join public.session_billing_adjustments a
where p.thread_id=md5('end enrolment supersedes pending charge')::uuid and a.sessions_students_id='a5320000-0000-4000-8000-000000000175';
select throws_ok($$select pg_temp.propose('correct recorded end','unenrol_admin_student','a5320000-0000-4000-8000-000000000160',
  jsonb_build_object('student_id','10000000-0000-0000-0000-000000000010','enrolment_id','a5320000-0000-4000-8000-000000000173',
    'effective_date',(now() at time zone 'Australia/Adelaide')::date+2,'reason','Fictional correction'))$$,
  'PT422',format('This enrolment has an end recorded for %s Adelaide time. Review the existing enrolment or its correction in /classes/a5320000-0000-4000-8000-000000000160.',
    to_char((now() at time zone 'Australia/Adelaide')::date+1,'FMDD Mon YYYY HH24:MI')),
  'an enrolment correction reports the saved end and Class link before any proposal');
select is((select count(*) from public.admin_agent_write_proposals where thread_id=md5('correct recorded end')::uuid),
  0::bigint,'the enrolment correction handoff creates no proposal');

reset role;
insert into public.sessions(id,type,subject_id,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000178','DRAFTING','a5320000-0000-4000-8000-000000000167',
  now()-interval '2 days',now()-interval '47 hours','ACTIVE');
insert into public.sessions_students(id,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000179','a5320000-0000-4000-8000-000000000178','10000000-0000-0000-0000-000000000010');
create temporary table before_due_charge as
select array_agg(jsonb_build_object('id',id,'status',status) order by id) as adjustments
from public.session_billing_adjustments where sessions_students_id='a5320000-0000-4000-8000-000000000179';
grant select on before_due_charge to authenticated;
insert into public.students_billing(student_id,stripe_customer_id,auto_bill_enabled,invoice_email_to_parents)
values ('10000000-0000-0000-0000-000000000010','cus_dev532_fictional_route',false,true)
on conflict(student_id) do update set auto_bill_enabled=false,invoice_email_to_parents=true;
update public.student_payment_methods set is_default=false where student_id='10000000-0000-0000-0000-000000000010';
insert into public.parents(id,first_name,last_name,email)
values ('a5320000-0000-4000-8000-000000000180','Fictional','Billing Recipient','dev532.review.parent@example.test');
insert into public.parents_students(parent_id,student_id)
values ('a5320000-0000-4000-8000-000000000180','10000000-0000-0000-0000-000000000010');
set local role authenticated;
select throws_ok($$select pg_temp.propose('review manual payment routing','log_admin_student_absence','10000000-0000-0000-0000-000000000010',
  '{"notice":"late","reasonCategory":"approved_absence","operations":[
    {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000179","billing_treatment":"charge"}]}')$$,
  'PT422','The provider invoice email is unverified for this immediate manual charge. Review this Student at /students/10000000-0000-0000-0000-000000000010?tab=billing.',
  'an existing account still hands off immediate manual billing before proposal when provider email is unverified');
select is((select count(*) from public.admin_agent_write_proposals where thread_id=md5('review manual payment routing')::uuid),
  0::bigint,'the manual billing handoff stores no approval');
reset role;
insert into public.student_payment_methods(id,student_id,stripe_payment_method_id,card_brand,card_country,card_last4,
  card_exp_month,card_exp_year,is_default)
values ('a5320000-0000-4000-8000-000000000181','10000000-0000-0000-0000-000000000010','pm_dev532_fictional_route',
  'visa','AU','1234',12,2032,true);
update public.students_billing set auto_bill_enabled=true where student_id='10000000-0000-0000-0000-000000000010';
set local role authenticated;
select ok(pg_temp.propose('review auto payment routing','log_admin_student_absence','10000000-0000-0000-0000-000000000010',
  '{"notice":"late","reasonCategory":"approved_absence","operations":[
    {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000179","billing_treatment":"charge"}]}') is not null,
  'a fresh due-charge review includes the default card and current notice routes');
select is(domain_review#>>'{affectedSessions,0,originalBilling,immediateBillingRoute,paymentMethod}',
  'VISA ending in 1234','review shows the card without provider identifiers')
from public.admin_agent_write_proposals where thread_id=md5('review auto payment routing')::uuid;
update public.parents set email='dev532.changed.parent@example.test' where id='a5320000-0000-4000-8000-000000000180';
select is(pg_temp.decide('review auto payment routing'),'failed','changing an invoice address calls for a new billing review');
select is((select array_agg(jsonb_build_object('id',id,'status',status) order by id)
  from public.session_billing_adjustments where sessions_students_id='a5320000-0000-4000-8000-000000000179'),
  (select adjustments from before_due_charge),'the stale reviews leave the pre-existing billing queue unchanged');
select is((select planned_absence from public.sessions_students where id='a5320000-0000-4000-8000-000000000179'),
  false,'neither stale review writes an absence');

select ok(pg_temp.propose('review a due charge before dispatch','log_admin_student_absence','10000000-0000-0000-0000-000000000010',
  '{"notice":"late","reasonCategory":"approved_absence","operations":[
    {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000179","billing_treatment":"charge"}]}') is not null,
  'review the latest due charge before testing the handoff to billing');
select is(pg_temp.decide('review a due charge before dispatch'),'applied','apply the saved automatic-payment charge review');
reset role;
create temporary table approved_dispatch_fixture as
select id from public.session_billing_adjustments where sessions_students_id='a5320000-0000-4000-8000-000000000179'
  and status in ('pending','retryable') and kind='session_charge';
grant select on approved_dispatch_fixture to service_role;
select ok((select admin_agent_billing_review ? 'proposal' from public.session_billing_adjustments
  where id=(select id from approved_dispatch_fixture)),'approval binds the due adjustment before dispatch');
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is((select count(*) from public.claim_session_billing_adjustments_by_ids(
  array(select id from approved_dispatch_fixture),1)),1::bigint,'the worker claims the approved adjustment');
select is((public.get_admin_agent_billing_dispatch((select id from approved_dispatch_fixture))#>>'{billing,auto_bill_enabled}'),
  'true','the worker receives the same reviewed automatic collection facts');
reset role;
update public.students_billing set auto_bill_enabled=false where student_id='10000000-0000-0000-0000-000000000010';
set local role service_role;
select throws_ok($$select public.get_admin_agent_billing_dispatch((select id from approved_dispatch_fixture))$$,
  'PT409','Payment or invoice recipients changed after approval. Review the adjustment before retrying.',
  'a routing change during the deferred interval is rejected at dispatch');
reset role;
update public.students_billing set auto_bill_enabled=true where student_id='10000000-0000-0000-0000-000000000010';
update public.sessions set end_at=end_at+interval '1 hour' where id='a5320000-0000-4000-8000-000000000178';
set local role service_role;
select throws_ok($$select public.get_admin_agent_billing_dispatch((select id from approved_dispatch_fixture))$$,
  'PT409','The Session charge changed after approval. Review the adjustment before retrying.',
  'dispatch holds a now-different charge before any provider request');

reset role;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
insert into public.sessions(id,type,subject_id,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000186','DRAFTING','a5320000-0000-4000-8000-000000000167',
  now()+interval '12 days',now()+interval '12 days 1 hour','ACTIVE');
insert into public.sessions_students(id,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000187','a5320000-0000-4000-8000-000000000186','10000000-0000-0000-0000-000000000010');
insert into public.invoices(id,student_id,stripe_invoice_id,invoice_date,amount_due_cents,amount_paid_cents,currency,status)
values ('a5320000-0000-4000-8000-000000000188','10000000-0000-0000-0000-000000000010','in_dev532_reviewed_fictional_credit',
  current_date,5900,0,'AUD','open');
insert into public.invoice_items(invoice_id,sessions_students_id,stripe_invoice_item_id,amount_cents,
  description,is_subsidy,is_fee,line_kind,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000188','a5320000-0000-4000-8000-000000000187','ii_dev532_reviewed_fictional_credit',
  5900,'Fictional reviewed credit',false,false,'session_charge','a5320000-0000-4000-8000-000000000186',
  '10000000-0000-0000-0000-000000000010');
set local role authenticated;
select ok(pg_temp.propose('review credit email destinations','log_admin_student_absence','10000000-0000-0000-0000-000000000010',
  '{"notice":"extended","reasonCategory":"approved_absence","operations":[
    {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000187","billing_treatment":"credit"}]}') is not null,
  'preview a credit against a fictional open invoice');
select ok((domain_review#>'{affectedSessions,0,originalBilling,creditNotificationRoute,parentInvoiceEmails}') @>
  '[{"email":"dev532.changed.parent@example.test"}]'::jsonb,'the credit preview names the configured Parent email')
from public.admin_agent_write_proposals where thread_id=md5('review credit email destinations')::uuid;
update public.parents set email='dev532.credit.changed@example.test' where id='a5320000-0000-4000-8000-000000000180';
select is(pg_temp.decide('review credit email destinations'),'failed','changed credit notice recipients require fresh approval');
reset role;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
insert into public.students(id,first_name,last_name,status,email)
values ('a5320000-0000-4000-8000-000000000190','Fictional','First Charge','ACTIVE','dev532.first.customer@example.test');
insert into public.sessions(id,type,subject_id,start_at,end_at,status)
values
  ('a5320000-0000-4000-8000-000000000191','DRAFTING','a5320000-0000-4000-8000-000000000167',
    now()-interval '3 days',now()-interval '71 hours','ACTIVE'),
  ('a5320000-0000-4000-8000-000000000192','DRAFTING',
    (select subject_id from public.classes where id='20000000-0000-0000-0000-000000000001'),
    now()-interval '3 days',now()-interval '71 hours','ACTIVE');
insert into public.billing_pricing_overrides(subject_id,billing_type,hourly_rate_cents,currency,effective_from)
select subject_id,'DRAFTING',6123,'AUD',now()-interval '10 days'
from public.sessions where id='a5320000-0000-4000-8000-000000000192'
on conflict (subject_id,billing_type) do update set hourly_rate_cents=excluded.hourly_rate_cents,
  currency=excluded.currency,effective_from=excluded.effective_from,effective_until=null;
insert into public.sessions_students(id,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000193','a5320000-0000-4000-8000-000000000191','a5320000-0000-4000-8000-000000000190'),
  ('a5320000-0000-4000-8000-000000000194','a5320000-0000-4000-8000-000000000192','a5320000-0000-4000-8000-000000000190');
set local role authenticated;
select throws_ok($$select pg_temp.propose('first due charge without billing account','log_admin_student_absence',
  'a5320000-0000-4000-8000-000000000190',
  '{"notice":"late","reasonCategory":"approved_absence","operations":[
    {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000193","billing_treatment":"charge"}]}')$$,
  'PT422','An existing billing account is required for an immediate charge. Review this Student at /students/a5320000-0000-4000-8000-000000000190?tab=billing.',
  'a Student email cannot bypass the immediate charge account handoff');
select is((select count(*) from public.admin_agent_write_proposals where thread_id=md5('first due charge without billing account')::uuid),
  0::bigint,'the missing-account handoff has no Agent proposal');
select is((select count(*) from public.sessions_students where id='a5320000-0000-4000-8000-000000000193' and planned_absence),
  0::bigint,'the missing-account handoff writes no absence');
reset role;
insert into public.students_billing(student_id,stripe_customer_id)
values ('a5320000-0000-4000-8000-000000000190','cus_dev532_existing_batch');
select pg_temp.use_fictional_default_card('a5320000-0000-4000-8000-000000000190');
set local role authenticated;
select ok(pg_temp.propose('sibling due charges share existing billing','log_admin_student_absence',
  'a5320000-0000-4000-8000-000000000190',
  '{"notice":"late","reasonCategory":"approved_absence","operations":[
    {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000193","billing_treatment":"charge"},
    {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000194","billing_treatment":"charge"}]}') is not null,
  'review two otherwise eligible absences at the same time with different Subjects and one existing account');
select is(pg_temp.decide('sibling due charges share existing billing'),'applied','apply both same-time due charges');
reset role;
create temp table charge_siblings as
select a.id,assignment.session_id from public.session_billing_adjustments a
join public.sessions_students assignment on assignment.id=a.sessions_students_id
where assignment.student_id='a5320000-0000-4000-8000-000000000190' and a.kind='session_charge';
grant select on charge_siblings to service_role;
select is((select count(*) from charge_siblings),2::bigint,'two distinct durable charges');
select is((select count(*) from charge_siblings s join public.session_billing_adjustments a using(id)
  where (a.admin_agent_billing_review#>>'{price,session,id}')::uuid=s.session_id),2::bigint,
  'both charges bind their exact occurrences even when the times are identical');
select is((select count(distinct a.admin_agent_billing_review#>>'{price,charge,amountCents}')
  from charge_siblings s join public.session_billing_adjustments a using(id)),2::bigint,
  'the exact occurrence binding preserves distinct reviewed rates');
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is((select count(*) from public.claim_session_billing_adjustments_by_ids(array(select id from charge_siblings),2)),
  2::bigint,'the worker claims both charges for the reviewed existing account');
select is((select count(*) from charge_siblings
  where public.get_admin_agent_billing_dispatch(id)#>>'{billing,stripe_customer_id}'='cus_dev532_existing_batch'),
  2::bigint,'both distinct charges use the existing reviewed billing account');
with reviewed_siblings as materialized (
  select fixture.id,a.admin_agent_billing_review->>'proposal' as proposal_id
  from charge_siblings fixture join public.session_billing_adjustments a using(id)
)
select is((select count(*) from reviewed_siblings
  where public.get_admin_agent_billing_dispatch(id)->>'proposalId'=proposal_id),
  2::bigint,'the reviewed provider key can be separated from a later native attempt using the exact approval ID');
insert into public.session_billing_adjustments (
  id,sessions_students_id,kind,status,attempt_count,idempotency_key,reason_category,
  reviewed_stripe_invoice_id,reviewed_draft_deletion_pending
) values (
  md5('dev532-restored-draft-deletion')::uuid,'a5320000-0000-4000-8000-000000000193',
  'session_charge','processing',2,'dev532-restored-draft-deletion','system_reconciliation',
  'in_fictional_deleted_reviewed_draft',true
);
select is(public.finish_reviewed_draft_deletion(md5('dev532-restored-draft-deletion')::uuid,2,'in_fictional_deleted_reviewed_draft'),
  'failed','deletion cleanup keeps an already-payable native obligation visible for review');
select is((select last_error from public.session_billing_adjustments where id=md5('dev532-restored-draft-deletion')::uuid),
  'The booking became payable again while its reviewed draft was deleted. Review Billing Adjustments.',
  'the terminal receipt explains why the restored charge needs review');
select ok((select not reviewed_draft_deletion_pending and reviewed_stripe_invoice_id is null
  from public.session_billing_adjustments where id=md5('dev532-restored-draft-deletion')::uuid),
  'the cleared provider reference cannot replay the confirmed deletion');
delete from public.session_billing_adjustments where id=md5('dev532-restored-draft-deletion')::uuid;
update public.session_billing_adjustments set status='superseded',
  reviewed_invoice_create_requested_at=now()-interval '25 hours'
where id=(select id from charge_siblings where session_id='a5320000-0000-4000-8000-000000000191');
select is(public.enqueue_session_billing_adjustment(
  'a5320000-0000-4000-8000-000000000193',null,'system_reconciliation'),
  (select id from charge_siblings where session_id='a5320000-0000-4000-8000-000000000191'),
  'native restoration resolves the existing charge without assigning a new provider attempt');
select is((select a.status::text from public.session_billing_adjustments a join charge_siblings fixture using(id)
  where fixture.session_id='a5320000-0000-4000-8000-000000000191'),'superseded',
  'a saved create request must be reconciled before a later approval can reopen and bind the same charge');
update public.session_billing_adjustments set status='processing',reviewed_invoice_create_requested_at=null
where id=(select id from charge_siblings where session_id='a5320000-0000-4000-8000-000000000191');
select public.fail_session_billing_adjustment((select id from charge_siblings
  where session_id='a5320000-0000-4000-8000-000000000191'),'Fictional invoice completion write failure');
select ok(public.reserve_invoice_sessions(
  (select id from charge_siblings where session_id='a5320000-0000-4000-8000-000000000192'),
  'a5320000-0000-4000-8000-000000000190',array['a5320000-0000-4000-8000-000000000194'::uuid],
  'session_runner',(select id from charge_siblings where session_id='a5320000-0000-4000-8000-000000000192')),
  'reserve the second reviewed automatic charge');
update public.invoice_session_reservations set stripe_invoice_id='in_fictional_response_lost'
where sessions_students_id='a5320000-0000-4000-8000-000000000194';
select public.fail_session_billing_adjustment((select id from charge_siblings
  where session_id='a5320000-0000-4000-8000-000000000192'),'Fictional lost finalization acknowledgement');
select is(public.save_student_absence_decisions(
  '[{"original_sessions_students_id":"a5320000-0000-4000-8000-000000000194","student_id":"a5320000-0000-4000-8000-000000000190",
    "target_session_id":null,"mode":"edit","billing_treatment":"credit"}]',
  '00000000-0000-0000-0000-000000000001','admin_discretion','Fictional native choice to waive')->>'success','true',
  'native DEV-248 can save its new decision while finalization recovery waits');
select is((select a.status::text from public.session_billing_adjustments a
  where a.sessions_students_id='a5320000-0000-4000-8000-000000000194' and a.kind='session_charge'),
  'retryable','native DEV-248 leaves the unresolved provider invoice claimable for readback');
update public.session_billing_adjustments set next_attempt_at=now() where
  sessions_students_id='a5320000-0000-4000-8000-000000000194' and kind='session_charge';
select is((select count(*) from public.claim_session_billing_adjustments_by_ids(
  array(select id from charge_siblings where session_id='a5320000-0000-4000-8000-000000000192'),1)),
  1::bigint,'the exact reviewed charge remains available to the reconciliation runner');
reset role;
insert into public.invoices(id,student_id,stripe_invoice_id,invoice_date,amount_due_cents,amount_paid_cents,currency,status)
values ('a5320000-0000-4000-8000-000000000195','a5320000-0000-4000-8000-000000000190',
  'in_dev532_issued_fixture',current_date,6100,0,'AUD','open');
insert into public.invoice_items(id,invoice_id,sessions_students_id,stripe_invoice_item_id,amount_cents,
  description,is_subsidy,is_fee,line_kind,session_id,student_id,billing_adjustment_id)
select 'a5320000-0000-4000-8000-000000000196','a5320000-0000-4000-8000-000000000195',
  'a5320000-0000-4000-8000-000000000193','ii_dev532_issued_fixture',6100,'Fictional issued charge',
  false,false,'session_charge',session_id,'a5320000-0000-4000-8000-000000000190',id
from charge_siblings where session_id='a5320000-0000-4000-8000-000000000191';
update public.session_billing_adjustments set reviewed_issued_invoice=
  '{"stripeInvoiceId":"in_dev532_issued_fixture","matchesApproval":false}'
where id=(select id from charge_siblings where session_id='a5320000-0000-4000-8000-000000000191');
insert into public.sessions_staff(session_id,staff_id,type,created_by)
values ('a5320000-0000-4000-8000-000000000191','00000000-0000-0000-0000-000000000010','MAIN_TUTOR',
  '00000000-0000-0000-0000-000000000001');
insert into public.tutor_logs(id,session_id,created_by,logged_for_staff_id,session_type)
values ('a5320000-0000-4000-8000-000000000197','a5320000-0000-4000-8000-000000000191',
  '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','DRAFTING');
insert into public.tutor_logs_student_attendance(tutor_log_id,student_id,attended,was_trial,created_by)
values ('a5320000-0000-4000-8000-000000000197','a5320000-0000-4000-8000-000000000190',
  true,false,'00000000-0000-0000-0000-000000000001');
select is((select a.status::text from charge_siblings s join public.session_billing_adjustments a using(id)
  where s.session_id='a5320000-0000-4000-8000-000000000191'),'retryable'::text,
  'an ordinary Tutor Log save cannot mark a mismatched invoice processed despite its saved line');
update public.session_billing_adjustments set reviewed_issued_invoice=
  '{"stripeInvoiceId":"in_dev532_issued_fixture","matchesApproval":true}'
where id=(select id from charge_siblings where session_id='a5320000-0000-4000-8000-000000000191');
select public.enqueue_session_billing_adjustment('a5320000-0000-4000-8000-000000000193',null,'system_reconciliation');
select is((select a.status::text from charge_siblings s join public.session_billing_adjustments a using(id)
  where s.session_id='a5320000-0000-4000-8000-000000000191'),'succeeded'::text,
  'the native path can record an issued invoice whose saved verdict confirms the exact charge');
select is((select count(*) from public.session_billing_adjustments
  where sessions_students_id='a5320000-0000-4000-8000-000000000193'),1::bigint,'attendance does not create a second charge');
insert into public.credit_notes(invoice_id,stripe_credit_note_id,amount_cents,currency,status,source_invoice_item_id)
values ('a5320000-0000-4000-8000-000000000195','cn_dev532_existing_fixture',6100,'AUD','issued',
  'a5320000-0000-4000-8000-000000000196');
select throws_ok($$select private.admin_agent_session_billing_review(
  'a5320000-0000-4000-8000-000000000193',true)$$,'PT422',
  'This assignment already has a credit. Restore the charge through Session Details at /sessions/a5320000-0000-4000-8000-000000000191.',
  'restoration of a previously credited assignment opens native billing reconciliation');

reset role;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
update public.invoices set status='draft' where id='a5320000-0000-4000-8000-000000000188';
set local role authenticated;
select ok(pg_temp.propose('first reviewed draft invoice credit','log_admin_student_absence','10000000-0000-0000-0000-000000000010',
  '{"notice":"extended","reasonCategory":"approved_absence","operations":[
    {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000187","billing_treatment":"credit","reason_note":"Reviewed fictional credit reason"}]}') is not null,
  'review the credit against the ordinary draft invoice');
select is(pg_temp.decide('first reviewed draft invoice credit'),'applied','save the first reviewed absence');
reset role;
create temp table waiting_draft_credit as
select id from public.session_billing_adjustments
where sessions_students_id='a5320000-0000-4000-8000-000000000187' and kind='credit_note' and status='pending';
grant select on waiting_draft_credit to service_role;
select public.enqueue_session_billing_adjustment('a5320000-0000-4000-8000-000000000187',
  '00000000-0000-0000-0000-000000000001','system_reconciliation','Existing adjustment revalidated before processing');
select is((select reason_note from public.session_billing_adjustments where id=(select id from waiting_draft_credit)),
  'Reviewed fictional credit reason','revalidation preserves the operator reason until the Stripe credit command is saved');
savepoint check_waiting_credit;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is((select count(*) from public.claim_session_billing_adjustments_by_ids(
  array(select id from waiting_draft_credit),1)),0::bigint,'draft-invoice credit waits without using an attempt');
reset role;
update public.invoices set status='open' where id='a5320000-0000-4000-8000-000000000188';
set local role service_role;
select is((select count(*) from public.claim_session_billing_adjustments_by_ids(
  array(select id from waiting_draft_credit),1)),1::bigint,'native finalization makes the approved credit claimable');
rollback to check_waiting_credit;
update public.sessions_students set planned_absence=false,is_credited=false where id='a5320000-0000-4000-8000-000000000187';
select public.enqueue_session_billing_adjustment('a5320000-0000-4000-8000-000000000187',
  '00000000-0000-0000-0000-000000000001','attendance_correction');
create temp table prior_approved_credit as
select id,admin_agent_billing_review from public.session_billing_adjustments
where sessions_students_id='a5320000-0000-4000-8000-000000000187' and kind='credit_note' and status='superseded';
select is((select count(*) from prior_approved_credit),1::bigint,'the manual clear supersedes the unused credit');
update public.parents set email='dev532.credit.reapproved@example.test' where id='a5320000-0000-4000-8000-000000000180';
update public.invoice_items set amount_cents=6275 where stripe_invoice_item_id='ii_dev532_reviewed_fictional_credit';
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}';
select ok(pg_temp.propose('second reviewed draft invoice credit','log_admin_student_absence','10000000-0000-0000-0000-000000000010',
  '{"notice":"extended","reasonCategory":"approved_absence","operations":[
    {"original_sessions_students_id":"a5320000-0000-4000-8000-000000000187","billing_treatment":"credit"}]}') is not null,
  'review the current route before saving a fresh absence');
select is(pg_temp.decide('second reviewed draft invoice credit'),'applied','save the fresh absence with its new review');
reset role;
select ok((select a.admin_agent_billing_review->>'proposal' is distinct from p.admin_agent_billing_review->>'proposal'
  and a.admin_agent_billing_review->>'routeFingerprint' is distinct from p.admin_agent_billing_review->>'routeFingerprint'
  and a.status='pending'
  from public.session_billing_adjustments a join prior_approved_credit p using(id)),
  'the reopened credit retains its durable ID and takes the fresh approved recipient facts');
select is((select a.amount_cents from public.session_billing_adjustments a join prior_approved_credit p using(id)),
  6275,'the safely reopened obligation takes the newly reviewed draft invoice amount');
select is((select a.created_by from public.session_billing_adjustments a join prior_approved_credit p using(id)),
  '00000000-0000-0000-0000-000000000002'::uuid,'the first unclaimed credit takes the fresh approval actor');
select is((select a.reason_category from public.session_billing_adjustments a join prior_approved_credit p using(id)),
  'extended_absence','the fresh approved reason is attributed to the reopened credit');

reset role;
insert into public.sessions(id,type,subject_id,billing_type,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000499','DRAFTING','a5320000-0000-4000-8000-000000000167',
  'DRAFTING',now()+interval '1 second',now()+interval '1 hour','ACTIVE');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select pg_temp.propose('book after the cutoff','add_admin_session_student',
  'a5320000-0000-4000-8000-000000000499','{"person_id":"a5320000-0000-4000-8000-000000000182"}')$$,
  'PT422','This new booking is after the overnight billing cutoff and before Session start. Review billing in AdminWeb at /sessions/a5320000-0000-4000-8000-000000000499.',
  'a billable Session booking in the uncovered interval hands off before proposal');
select is((select count(*) from public.sessions_students where session_id='a5320000-0000-4000-8000-000000000499'),
  0::bigint,'the billing cutoff handoff writes no assignment');
select is((public.assign_admin_class_staff_now('a5320000-0000-4000-8000-000000000183',
  '00000000-0000-0000-0000-000000000010')).assigned_at, now(),'ordinary Start now is stamped by the database');
select is((public.assign_admin_class_staff_now('a5320000-0000-4000-8000-000000000183',
  '00000000-0000-0000-0000-000000000010')).assigned_by, '00000000-0000-0000-0000-000000000001'::uuid,
  'the ordinary Start now retry keeps its original authenticated attribution');
reset role;
insert into public.classes(id,subject_id,day_of_week,start_time,end_time,status,session_type,session_start_date,session_end_date)
values ('a5320000-0000-4000-8000-000000000485','a5320000-0000-4000-8000-000000000167',1,'10:00','11:00',
  'ACTIVE','CLASS',current_date,current_date+30);
insert into public.staff(id,first_name,last_name,status,role)
values ('a5320000-0000-4000-8000-000000000486','Fictional','Stale Start Now', 'ACTIVE','TUTOR');
update public.staff set status='INACTIVE' where id='a5320000-0000-4000-8000-000000000486';
set local role authenticated;
select throws_ok($$select public.assign_admin_class_staff_now('a5320000-0000-4000-8000-000000000485',
  'a5320000-0000-4000-8000-000000000486')$$,
  'PT422','The Staff member is unavailable.','Start now rejects Staff deactivated after selection');
select lives_ok($$select public.retire_business_record('staff','a5320000-0000-4000-8000-000000000486')$$,
  'retire the fictional inactive Staff member through the native workflow');
select throws_ok($$select public.assign_admin_class_staff_now('a5320000-0000-4000-8000-000000000485',
  'a5320000-0000-4000-8000-000000000486')$$,
  'PT422','The Staff member is unavailable.','Start now rejects retired Staff');
reset role;
set local app.class_schedule_apply='true';
set local app.class_session_type='CLASS';
set local app.class_billing_type='CLASS';
update public.classes set status='INACTIVE' where id='a5320000-0000-4000-8000-000000000485';
set local app.class_schedule_apply='';
set local app.class_session_type='';
set local app.class_billing_type='';
set local role authenticated;
select throws_ok($$select public.assign_admin_class_staff_now('a5320000-0000-4000-8000-000000000485',
  '00000000-0000-0000-0000-000000000010')$$,
  'PT422','The Class is unavailable for a staffing change.','Start now rejects a Class deactivated after selection');
select is((select count(*) from public.classes_staff where class_id='a5320000-0000-4000-8000-000000000485'),
  0::bigint,'all stale selections leave Class staffing unchanged');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select ok(pg_temp.propose('retained cutoff fixture','create_admin_class',null,(
  select jsonb_build_object('schedule',jsonb_build_object(
    'class_id','a5320000-0000-4000-8000-000000000496','session_type','CLASS',
    'subject_id','a5320000-0000-4000-8000-000000000167','billing_type','CLASS',
    'cohort_label','Fictional Retained Cutoff','status','ACTIVE','schedule_type','CUSTOM',
    'start_date',slot.actual::date,'end_date',slot.actual::date,'effective_from',slot.actual::date,
    'timezone','Australia/Adelaide','custom_sessions',jsonb_build_array(jsonb_build_object(
      'date',slot.actual::date,'start_time',slot.actual::time,'end_time',(slot.actual + interval '5 minutes')::time
    ))))
  from (select date_trunc('minute',(now() at time zone 'Australia/Adelaide')+interval '5 minutes') candidate) upcoming
  cross join lateral (select case when upcoming.candidate::time >= time '23:50'
    then date_trunc('day',upcoming.candidate)+interval '1 day 1 minute' else upcoming.candidate end actual) slot
)) is not null,'review a cutoff-gap occurrence while its roster is empty');
select is(pg_temp.decide('retained cutoff fixture'),'applied','create the fictional cutoff-gap Class');
reset role;
update public.sessions set status='INACTIVE',calendar_tombstone_until=now()+interval '3 days'
where class_id='a5320000-0000-4000-8000-000000000496';
insert into public.sessions_students(id,session_id,student_id)
select 'a5320000-0000-4000-8000-000000000497',id,'a5320000-0000-4000-8000-000000000182'
from public.sessions where class_id='a5320000-0000-4000-8000-000000000496';
set local role authenticated;
select throws_ok($$select pg_temp.propose('retained cutoff reactivate','change_admin_class',
  'a5320000-0000-4000-8000-000000000496',(select properties from public.admin_agent_write_proposals
    where thread_id=md5('retained cutoff fixture')::uuid))$$,
  'PT422','This new booking is after the overnight billing cutoff and before Session start. Review billing in AdminWeb at /classes/a5320000-0000-4000-8000-000000000496.',
  'reactivating a retained billable booking in the cutoff gap hands off before review');
select is((select status::text from public.sessions where class_id='a5320000-0000-4000-8000-000000000496'),
  'INACTIVE','the late hold preserves the existing cancelled occurrence');
reset role;


-- The Agent roster follows the restrictions in native Session Details.
insert into public.sessions(id,type,start_at,end_at,status) values
  ('a5320000-0000-4000-8000-000000000601','ADMIN_MEETING',now()+interval '107 days',now()+interval '107 days 1 hour','ACTIVE'),
  ('a5320000-0000-4000-8000-000000000602','CHECK_IN',now()-interval '4 days',now()-interval '4 days'+interval '1 hour','ACTIVE');
insert into public.sessions_staff(session_id,staff_id,type) values
  ('a5320000-0000-4000-8000-000000000602','a5320000-0000-4000-8000-000000000001','MAIN_TUTOR');
insert into public.sessions_students(session_id,student_id) values
  ('a5320000-0000-4000-8000-000000000602','10000000-0000-0000-0000-000000000010');
insert into public.tutor_logs(id,session_id,created_by,logged_for_staff_id,session_type) values
  ('a5320000-0000-4000-8000-000000000603','a5320000-0000-4000-8000-000000000602',
   '00000000-0000-0000-0000-000000000001','a5320000-0000-4000-8000-000000000001','CHECK_IN');

select throws_ok($$select pg_temp.propose('staff-only meeting','add_admin_session_student',
  'a5320000-0000-4000-8000-000000000601','{"person_id":"10000000-0000-0000-0000-000000000010"}')$$,
  'PT422','This Admin Meeting is Staff-only. Review its roster in Session Details at /sessions/a5320000-0000-4000-8000-000000000601.',
  'Student placement into an Admin Meeting stops before proposal');
select throws_ok($$select pg_temp.propose('logged Session add','add_admin_session_staff',
  'a5320000-0000-4000-8000-000000000602','{"person_id":"00000000-0000-0000-0000-000000000010","role":"MAIN_TUTOR"}')$$,
  'PT422','This Session has a Tutor Log. Review its roster in Session Details at /sessions/a5320000-0000-4000-8000-000000000602.',
  'a Tutor Log prevents adding Staff');
select throws_ok($$select pg_temp.propose('logged Session remove staff','remove_admin_session_staff',
  'a5320000-0000-4000-8000-000000000602','{"person_id":"a5320000-0000-4000-8000-000000000001"}')$$,
  'PT422','This Session has a Tutor Log. Review its roster in Session Details at /sessions/a5320000-0000-4000-8000-000000000602.',
  'a Tutor Log prevents removing Staff even without an attendance row');
select throws_ok($$select pg_temp.propose('logged Session remove student','remove_admin_session_student',
  'a5320000-0000-4000-8000-000000000602','{"person_id":"10000000-0000-0000-0000-000000000010"}')$$,
  'PT422','This Session has a Tutor Log. Review its roster in Session Details at /sessions/a5320000-0000-4000-8000-000000000602.',
  'a Tutor Log prevents removing an extra Student even without an attendance row');
select throws_ok($$select pg_temp.propose('remove Class booking from Session','remove_admin_session_student',
  'a5320000-0000-4000-8000-000000000002','{"person_id":"10000000-0000-0000-0000-000000000010"}')$$,
  'PT422','This Student is on the Class roster. Review enrolment at /classes/20000000-0000-0000-0000-000000000001.',
  'ordinary Class enrolments are managed through the Class roster');

insert into public.sessions(id,type,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000604','CHECK_IN',
  ((now() at time zone 'Australia/Adelaide')::date + time '23:58') at time zone 'Australia/Adelaide',
  ((now() at time zone 'Australia/Adelaide')::date + time '23:59') at time zone 'Australia/Adelaide','ACTIVE';
insert into public.sessions_students(session_id,student_id) values
  ('a5320000-0000-4000-8000-000000000604','10000000-0000-0000-0000-000000000010');
select throws_ok($$select pg_temp.propose('booked Session becomes billable','change_admin_session',
  'a5320000-0000-4000-8000-000000000604',jsonb_build_object('send_automated_texts',false,'session',
    jsonb_build_object('type','DRAFTING','subject_id',(select subject_id from public.classes
      where id='20000000-0000-0000-0000-000000000001'))))$$,
  'PT422','This change can affect the charge or billing day for a booked Session. Review it in AdminWeb at /sessions/a5320000-0000-4000-8000-000000000604.',
  'a booked Session cannot become billable after the nightly cutoff without handoff');
select is((select billing_type from public.sessions where id='a5320000-0000-4000-8000-000000000604'),
  null::public.billing_type,'the reviewed handoff leaves the existing booking non-billable');
select is((select count(*) from public.session_billing_adjustments adj
  join public.sessions_students booking on booking.id=adj.sessions_students_id
  where booking.session_id='a5320000-0000-4000-8000-000000000604'),
  0::bigint,'the held price transition creates no adjustment');

insert into public.sessions(id,type,start_at,end_at,status)
values ('a5320000-0000-4000-8000-000000000605','CHECK_IN',now()+interval '107 days 1 hour',
  now()+interval '107 days 2 hours','ACTIVE');
insert into public.sessions_parents(session_id,parent_id)
select 'a5320000-0000-4000-8000-000000000605',result_id from public.admin_agent_write_proposals
where thread_id=md5('parent create')::uuid;
select throws_ok($$select pg_temp.propose('parent booking into staff-only meeting','change_admin_session',
  'a5320000-0000-4000-8000-000000000605','{"send_automated_texts":false,"session":{"type":"ADMIN_MEETING"}}')$$,
  'PT422','An Admin Meeting cannot retain Student or Parent bookings. Review those bookings in Session Details at /sessions/a5320000-0000-4000-8000-000000000605.',
  'a Parent-only Session cannot convert into a Staff-only meeting');
select is((select count(*) from public.sessions_parents where session_id='a5320000-0000-4000-8000-000000000605'),
  1::bigint,'the requested conversion preserves the original Parent reservation');

insert into public.students(id,first_name,last_name,status) values
  ('a5320000-0000-4000-8000-000000000606','Fictional','One-off Student','ACTIVE');
insert into public.sessions(id,type,class_id,subject_id,start_at,end_at,status)
select 'a5320000-0000-4000-8000-000000000607','CLASS',id,subject_id,now()+interval '12 days',
  now()+interval '12 days 1 hour','ACTIVE' from public.classes where id='a5320000-0000-4000-8000-000000000020';
insert into public.sessions_students(session_id,student_id)
values ('a5320000-0000-4000-8000-000000000607','a5320000-0000-4000-8000-000000000606');
insert into public.classes_students(id,class_id,student_id,enrolled_at)
values ('a5320000-0000-4000-8000-000000000608','a5320000-0000-4000-8000-000000000020',
  'a5320000-0000-4000-8000-000000000606',now()+interval '26 days');
select ok(pg_temp.propose('remove before future Class enrolment','remove_admin_session_student',
  'a5320000-0000-4000-8000-000000000607','{"person_id":"a5320000-0000-4000-8000-000000000606"}') is not null,
  'a later Class enrolment does not prevent reviewing the earlier extra booking');
select is(pg_temp.decide('remove before future Class enrolment'),'applied',
  'remove the earlier one-off Session booking without ending the later enrolment');

select throws_ok($$select pg_temp.propose('Class attached Admin Meeting','create_admin_session',null,
  jsonb_build_object('session',jsonb_build_object('type','ADMIN_MEETING',
    'class_id','20000000-0000-0000-0000-000000000001','start_at',now()+interval '80 days','end_at',now()+interval '80 days 1 hour')))$$,
  'PT422','An Admin Meeting is Staff-only and has no Class, Subject or billing type. Use the existing Admin Meeting workflow.',
  'Agent meeting review rejects a Class attachment that could add billable Students');
insert into public.students(id,first_name,last_name,status) values
  ('a5320000-0000-4000-8000-000000000953','Fictional','Meeting Exclusion','ACTIVE');
insert into public.sessions(id,type,class_id,start_at,end_at,status) values (
  'a5320000-0000-4000-8000-000000000954','ADMIN_MEETING','20000000-0000-0000-0000-000000000001',
  now()+interval '80 days',now()+interval '80 days 1 hour','ACTIVE');
select is((select billing_type from public.sessions where id='a5320000-0000-4000-8000-000000000954'),
  null::public.billing_type,'a legacy Class-attached Admin Meeting is nonbillable on native copy');
insert into public.classes_students(id,class_id,student_id,enrolled_at) values
  ('a5320000-0000-4000-8000-000000000956','a5320000-0000-4000-8000-000000000020',
  'a5320000-0000-4000-8000-000000000953',now()+interval '79 days');
select is((select count(*) from public.sessions_students where session_id='a5320000-0000-4000-8000-000000000954'
  and student_id='a5320000-0000-4000-8000-000000000953'),0::bigint,
  'native Class enrolment cannot add a Student to an incorrectly Class-linked Admin Meeting');

-- Native timetable expansion distinguishes strict subsets and complete matches.
create temporary table duplicate_class_schedule as select jsonb_build_object(
  'class_id','a5320000-0000-4000-8000-000000000610','session_type','HOMEWORK_HELP',
  'cohort_label','Fictional canonical timetable','status','ACTIVE',
  'schedule_type','CUSTOM','start_date',current_date+105,'end_date',current_date+110,
  'effective_from',current_date+105,'timezone','Australia/Adelaide',
  'custom_sessions',jsonb_build_array(
    jsonb_build_object('date',current_date+105,'start_time','13:00','end_time','14:00'),
    jsonb_build_object('date',current_date+110,'start_time','14:00','end_time','15:00'))
) value;
select ok(pg_temp.propose('canonical custom Class','create_admin_class',null,
  jsonb_build_object('schedule',(select value from duplicate_class_schedule))) is not null,'review the original two-slot timetable');
select is(pg_temp.decide('canonical custom Class'),'applied','materialize its canonical slots');
select ok(pg_temp.propose('strict subset Class','create_admin_class',null,
  jsonb_build_object('schedule',(select jsonb_set(value,'{custom_sessions}',jsonb_build_array(value#>'{custom_sessions,0}'))
    || '{"class_id":"a5320000-0000-4000-8000-000000000611"}'::jsonb from duplicate_class_schedule))) is not null,
  'a strict subset of the original slots can describe a distinct Class');
select throws_ok($$select pg_temp.propose('exact duplicate custom Class','create_admin_class',null,
  jsonb_build_object('schedule',(select value || '{"class_id":"a5320000-0000-4000-8000-000000000612"}'::jsonb
    from duplicate_class_schedule)))$$,
  'PT422','A matching Class already exists. Review it at /classes/a5320000-0000-4000-8000-000000000610.',
  'a second Class ID cannot duplicate the complete native timetable');
select ok(pg_temp.propose('retire original custom Class','change_admin_class','a5320000-0000-4000-8000-000000000610',
  jsonb_build_object('schedule',(select jsonb_set(value,'{status}','"INACTIVE"') from duplicate_class_schedule)))
  is not null,'review deactivation with the ordinary timetable preview');
select is(pg_temp.decide('retire original custom Class'),'applied','deactivate the original timetable before detecting a retired match');
select throws_ok($$select pg_temp.propose('inactive duplicate custom Class','create_admin_class',null,
  jsonb_build_object('schedule',(select value || '{"class_id":"a5320000-0000-4000-8000-000000000612"}'::jsonb
    from duplicate_class_schedule)))$$,
  'PT422','A matching Class is inactive. Review it at /classes/a5320000-0000-4000-8000-000000000610.',
  'the handoff identifies a matching inactive Class');

create temporary table duplicate_class_recurrence as select jsonb_build_object(
  'class_id','a5320000-0000-4000-8000-000000000613','session_type','HOMEWORK_HELP',
  'cohort_label','Fictional canonical recurrence','status','ACTIVE',
  'schedule_type','RECURRING','start_date',current_date+112,'end_date',current_date+139,
  'effective_from',current_date+112,'timezone','Australia/Adelaide','frequency_weeks',1,'anchor_date',current_date+112,
  'recurring_rows','[{"day_of_week":2,"start_time":"13:00","end_time":"14:00","position":0},
    {"day_of_week":2,"start_time":"14:30","end_time":"15:30","position":1}]'::jsonb
) value;
select ok(pg_temp.propose('canonical recurring Class','create_admin_class',null,
  jsonb_build_object('schedule',(select value from duplicate_class_recurrence))) is not null,'review the two-slot recurring timetable');
select is(pg_temp.decide('canonical recurring Class'),'applied','materialize the recurring slots');
select ok(pg_temp.propose('distinct recurring Class','create_admin_class',null,
  jsonb_build_object('schedule',(select jsonb_set(jsonb_set(value,'{recurring_rows,1,start_time}','"16:00"'),
    '{recurring_rows,1,end_time}','"17:00"') || '{"class_id":"a5320000-0000-4000-8000-000000000614"}'::jsonb
    from duplicate_class_recurrence))) is not null,'the first matching start and weekdays do not hide different later slots');

reset role;
insert into public.messages(id,conversation_id,direction,body,status,scheduled_at,to_number_e164,created_by_staff_id,created_at)
values ('a5320000-0000-4000-8000-000000000951','a5320000-0000-4000-8000-000000000164','OUTBOUND',
  'Fictional ordinary scheduled text','SCHEDULED',now()-interval '30 seconds','+61491570198','00000000-0000-0000-0000-000000000001',
  now()-interval '2 minutes');
insert into public.messages(conversation_id,direction,body,status,to_number_e164,from_number_e164,created_at)
values ('a5320000-0000-4000-8000-000000000164','INBOUND','Fictional unread text after scheduling','RECEIVED',
  '+61491570007','+61491570198', now()-interval '1 minute');
delete from public.conversation_reads where conversation_id='a5320000-0000-4000-8000-000000000164';
update public.conversations set assigned_staff_id='00000000-0000-0000-0000-000000000001'
where id='a5320000-0000-4000-8000-000000000164';
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is(public.record_scheduled_sms_status(
  'a5320000-0000-4000-8000-000000000951','SMordinaryaccepted','DELIVERED'),false,
  'a callback cannot acquire an unclaimed ordinary scheduled attempt');
update public.messages set status='SENDING' where id='a5320000-0000-4000-8000-000000000951';
update public.messages set status='AMBIGUOUS' where id='a5320000-0000-4000-8000-000000000951';
select is(public.record_scheduled_sms_status(
  'a5320000-0000-4000-8000-000000000951','SMordinaryaccepted','DELIVERED'),true,
  'a signed callback can reconcile an ordinary scheduled attempt with no acknowledgement SID');
select is((select assigned_staff_id from public.conversations where id='a5320000-0000-4000-8000-000000000164'),
  null::uuid,'the callback clears the scheduled assignment when a newer inbound message prevents automatic read');
update public.conversations set assigned_staff_id='00000000-0000-0000-0000-000000000001'
where id='a5320000-0000-4000-8000-000000000164';
select is(public.record_scheduled_sms_status(
  'a5320000-0000-4000-8000-000000000951','SMordinaryaccepted','SENDING'),true,
  'a late acknowledgement uses the same provider SID');
select is((select status from public.messages where id='a5320000-0000-4000-8000-000000000951'),
  'DELIVERED','a late acknowledgement preserves the scheduled delivery outcome');
select is((select assigned_staff_id from public.conversations where id='a5320000-0000-4000-8000-000000000164'),
  '00000000-0000-0000-0000-000000000001'::uuid,'a later ordinary assignment to the same Staff member is preserved');
reset role;

insert into public.classes(id,subject_id,day_of_week,start_time,end_time,status,session_type,session_start_date,session_end_date)
select 'a5320000-0000-4000-8000-000000000975',subject_id,1,'10:00','11:00','ACTIVE','CLASS',current_date+10,current_date+31
from public.classes where id='a5320000-0000-4000-8000-000000000020';
insert into public.students(id,first_name,last_name,status) values
  ('a5320000-0000-4000-8000-000000000960','Fictional','Independent Replacement','ACTIVE');
insert into public.sessions(id,type,class_id,subject_id,start_at,end_at,status)
select fixture.id::uuid,fixture.type::public.session_type,
  case when fixture.type='CLASS' then c.id end,c.subject_id,now()+fixture.starts,now()+fixture.starts+interval '1 hour','ACTIVE'
from public.classes c
cross join (values
  ('a5320000-0000-4000-8000-000000000961','DRAFTING',interval '21 days 4 hours'),
  ('a5320000-0000-4000-8000-000000000962','DRAFTING',interval '22 days 4 hours'),
  ('a5320000-0000-4000-8000-000000000963','CLASS',interval '25 days 4 hours'),
  ('a5320000-0000-4000-8000-000000000964','CLASS',interval '26 days 4 hours')
) fixture(id,type,starts)
where c.id='a5320000-0000-4000-8000-000000000975';
insert into public.sessions_students(id,session_id,student_id)
select fixture.assignment::uuid,fixture.session::uuid,'a5320000-0000-4000-8000-000000000960'
from (values
  ('a5320000-0000-4000-8000-000000000965','a5320000-0000-4000-8000-000000000961'),
  ('a5320000-0000-4000-8000-000000000966','a5320000-0000-4000-8000-000000000962'),
  ('a5320000-0000-4000-8000-000000000967','a5320000-0000-4000-8000-000000000963'),
  ('a5320000-0000-4000-8000-000000000968','a5320000-0000-4000-8000-000000000964')
) fixture(assignment,session);
update public.sessions_students
set planned_absence=true,is_rescheduled=true,absence_billing_treatment='credit',
  rescheduled_sessions_students_id=case when id='a5320000-0000-4000-8000-000000000965'
    then 'a5320000-0000-4000-8000-000000000967'::uuid else 'a5320000-0000-4000-8000-000000000968'::uuid end
where id in ('a5320000-0000-4000-8000-000000000965','a5320000-0000-4000-8000-000000000966');
insert into public.invoices(id,student_id,stripe_invoice_id,invoice_date,amount_due_cents,amount_paid_cents,currency,status)
values ('a5320000-0000-4000-8000-000000000969','a5320000-0000-4000-8000-000000000960',
  'in_fictional_independent_replacement',current_date,0,7000,'AUD','paid');
insert into public.invoice_items(invoice_id,sessions_students_id,stripe_invoice_item_id,amount_cents,
  description,is_subsidy,is_fee,line_kind,session_id,student_id)
values ('a5320000-0000-4000-8000-000000000969','a5320000-0000-4000-8000-000000000967',
  'ii_fictional_independent_replacement',7000,'Fictional paid replacement',false,false,'session_charge',
  'a5320000-0000-4000-8000-000000000963','a5320000-0000-4000-8000-000000000960');
insert into public.classes_students(id,class_id,student_id,enrolled_at)
values ('a5320000-0000-4000-8000-000000000970','a5320000-0000-4000-8000-000000000975',
  'a5320000-0000-4000-8000-000000000960',now()+interval '19 days');
insert into public.session_billing_adjustments(
  id,sessions_students_id,kind,source_invoice_item_id,amount_cents,currency,idempotency_key,reason_category)
select 'a5320000-0000-4000-8000-000000000982',sessions_students_id,'credit_note',id,amount_cents,'AUD',
  'fixture-prior-independent-credit','admin_discretion'
from public.invoice_items where stripe_invoice_item_id='ii_fictional_independent_replacement';
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
set local role authenticated;
select ok(pg_temp.propose('preserve independent replacements','unenrol_admin_student','a5320000-0000-4000-8000-000000000975',
  jsonb_build_object('student_id','a5320000-0000-4000-8000-000000000960',
  'enrolment_id','a5320000-0000-4000-8000-000000000970','effective_date',current_date+24,'reason','Fictional end')) is not null,
  'review the destination Class end after the independent replacement bookings');
select is((select count(*) from public.admin_agent_write_proposals p
  cross join lateral jsonb_array_elements(p.domain_review->'affectedSessions') as a
  where p.thread_id=md5('preserve independent replacements')::uuid
    and a->>'bookingAction'='Keep this independently booked replacement and its existing billing.'),
  2::bigint,'the review shows that both independent replacements remain booked');
select is(pg_temp.decide('preserve independent replacements'),'applied','save the destination Class end');
select is((select count(*) from public.sessions_students original join public.sessions_students linked
  on linked.id=original.rescheduled_sessions_students_id
  where original.id in ('a5320000-0000-4000-8000-000000000965','a5320000-0000-4000-8000-000000000966')
    and not linked.planned_absence),2::bigint,'original links and both replacement bookings survive unenrolment');
select is((select count(*) from public.session_billing_adjustments where sessions_students_id in (
  'a5320000-0000-4000-8000-000000000967','a5320000-0000-4000-8000-000000000968')),
  1::bigint,'the independent replacements retain only their pre-existing adjustment');
select is((select status::text from public.session_billing_adjustments where id='a5320000-0000-4000-8000-000000000982'),
  'pending','ending the Class does not change the prior credit');
select is((select domain_result->'billingAdjustmentIds' from public.admin_agent_write_proposals
  where thread_id=md5('preserve independent replacements')::uuid),'[]'::jsonb,
  'the enrolment-end receipt does not dispatch a prior credit unrelated to the change');
reset role;

insert into auth.users(id,email) values ('a5320000-0000-4000-8000-000000000971','dev532-cohort@example.test');
insert into public.students(id,user_id,first_name,last_name,status)
values ('a5320000-0000-4000-8000-000000000972','a5320000-0000-4000-8000-000000000971',
  'Fictional','Date Bound UCAT Student','ACTIVE');
insert into public.staff_subjects(staff_id,subject_id)
select '00000000-0000-0000-0000-000000000010',id from public.subjects where name='UCAT'
on conflict do nothing;
insert into public.classes(id,subject_id,day_of_week,start_time,end_time,status,session_type,session_start_date,session_end_date)
select 'a5320000-0000-4000-8000-000000000973',id,1,'10:00','11:00','ACTIVE','CLASS',current_date-5,current_date+15
from public.subjects where name='UCAT';
insert into public.classes_students(id,class_id,student_id,enrolled_at,unenrolled_at)
values ('a5320000-0000-4000-8000-000000000974','a5320000-0000-4000-8000-000000000973',
  'a5320000-0000-4000-8000-000000000972',now()+interval '1 day',now()+interval '5 days');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000010","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from public.vtutor_ucat_student_progress_summary where student_id='a5320000-0000-4000-8000-000000000972'),
  0::bigint,'future-only enrolment does not grant the UCAT Tutor reporting row');
reset role;
update public.classes_students set enrolled_at=now() where id='a5320000-0000-4000-8000-000000000974';
set local role authenticated;
select is((select count(*) from public.vtutor_ucat_student_progress_summary where student_id='a5320000-0000-4000-8000-000000000972'),
  1::bigint,'at the effective start the linked Student is visible despite a future end');
reset role;
update public.classes_students set enrolled_at=now()-interval '1 hour',unenrolled_at=now()
where id='a5320000-0000-4000-8000-000000000974';
set local role authenticated;
select is((select count(*) from public.vtutor_ucat_student_progress_summary where student_id='a5320000-0000-4000-8000-000000000972'),
  0::bigint,'at the effective end the sole in-person grant expires');
reset role;

-- A credit reversal can be persisted after its adjustment succeeded.
-- Reuse the invoice fixture as an absent, waived booking for the
-- equivalent-credit case. Its earlier recorded attendance must be cleared.
update public.sessions_students
set planned_absence=true,absence_billing_treatment='credit',is_credited=true
where id='a5320000-0000-4000-8000-000000000193';
update public.tutor_logs_student_attendance set attended=false
where tutor_log_id='a5320000-0000-4000-8000-000000000197'
  and student_id='a5320000-0000-4000-8000-000000000190';
insert into public.session_billing_adjustments(id,sessions_students_id,kind,status,source_invoice_item_id,
  amount_cents,currency,reason_category,idempotency_key)
values (md5('dev532-reversed-dependency')::uuid,'a5320000-0000-4000-8000-000000000193','credit_note',
  'succeeded','a5320000-0000-4000-8000-000000000196',6100,'AUD','approved_absence','dev532-reversed-dependency');
insert into public.session_billing_adjustments(id,sessions_students_id,kind,status,reason_category,idempotency_key,
  depends_on_adjustment_id,next_attempt_at)
values (md5('dev532-reversed-replacement')::uuid,'a5320000-0000-4000-8000-000000000968','session_charge',
  'pending','approved_absence','dev532-reversed-replacement',md5('dev532-reversed-dependency')::uuid,now());
update public.credit_notes set billing_adjustment_id=md5('dev532-reversed-dependency')::uuid,
  status='void',voided_at=clock_timestamp()
where stripe_credit_note_id='cn_dev532_existing_fixture';
select is(public.get_session_billing_credit_dispatch(md5('dev532-reversed-replacement')::uuid),
  '{"hold":"A required credit was voided. Review Billing Adjustments before collecting the replacement charge.","credits":[]}'::jsonb,
  'the dispatch snapshot holds a voided credit without returning it as provider evidence');
select ok(public.session_billing_credit_prerequisite_hold(md5('dev532-reversed-replacement')::uuid)
  like 'A required credit was voided.%','a voided credit overrides its successful dependency verdict');
select is((select count(*) from private.claim_session_billing_adjustments_matching(1,
  array[md5('dev532-reversed-replacement')::uuid])),0::bigint,'no dependent charge is dispatched against the voided credit');
select is((select status::text from public.session_billing_adjustments where id=md5('dev532-reversed-dependency')::uuid),
  'succeeded','the original processed adjustment retains its history');
update public.session_billing_adjustments set reviewed_stripe_invoice_id='in_dev532_replacement_recovery'
where id=md5('dev532-reversed-replacement')::uuid;
select is((select count(*) from private.claim_session_billing_adjustments_matching(1,
  array[md5('dev532-reversed-replacement')::uuid])),1::bigint,
  'a previously attempted provider invoice remains eligible for read-only recovery despite the credit reversal');

update public.session_billing_adjustments
set status='retryable', reviewed_stripe_invoice_id=null,
  deferred_invoice_attempt='{"generation":0,"requestedAt":1796956800000}'
where id=md5('dev532-reversed-replacement')::uuid;
select is((select count(*) from private.claim_session_billing_adjustments_matching(1,
  array[md5('dev532-reversed-replacement')::uuid])),1::bigint,
  'a lost deferred draft creation response remains claimable for provider lookup');
select ok(public.get_session_billing_credit_dispatch(md5('dev532-reversed-replacement')::uuid)->>'hold'
  like 'A required credit was voided.%','the unknown attempt is eligible only for recovery');

update public.session_billing_adjustments
set status='retryable', deferred_invoice_attempt=deferred_invoice_attempt || '{"stripeInvoiceId":"in_dev532_deferred_recovery"}'
where id=md5('dev532-reversed-replacement')::uuid;
select is((select count(*) from private.claim_session_billing_adjustments_matching(1,
  array[md5('dev532-reversed-replacement')::uuid])),1::bigint,
  'an exact deferred invoice remains claimable for read-only recovery after the credit reversal');
select ok(public.get_session_billing_credit_dispatch(md5('dev532-reversed-replacement')::uuid)->>'hold'
  like 'A required credit was voided.%','the deferred recovery claim does not authorize new collection');

update public.session_billing_adjustments set deferred_invoice_attempt=null,
  reviewed_stripe_invoice_id='in_dev532_replacement_recovery'
where id=md5('dev532-reversed-replacement')::uuid;

update public.session_billing_adjustments set admin_agent_billing_review='{}'
where id=md5('dev532-reversed-replacement')::uuid;
select throws_ok($$select public.get_admin_agent_billing_dispatch(md5('dev532-reversed-replacement')::uuid)$$,
  'PT409','A required credit was voided. Review Billing Adjustments before collecting the replacement charge.',
  'the final reviewed charge authorization refuses fresh collection for this same invoice reference');

insert into public.credit_notes(invoice_id,stripe_credit_note_id,amount_cents,currency,status,source_invoice_item_id)
select invoice_id,'cn_dev532_equivalent_prerequisite',6100,'aud','issued',id
from public.invoice_items where id='a5320000-0000-4000-8000-000000000196';
select is(public.session_billing_credit_prerequisite_hold(md5('dev532-reversed-replacement')::uuid),
  null::text,'a sufficient issued credit for the same source overrides the earlier reversal');
select ok(public.get_session_billing_credit_dispatch(md5('dev532-reversed-replacement')::uuid)->>'hold' is null
  and public.get_session_billing_credit_dispatch(md5('dev532-reversed-replacement')::uuid)#>>'{credits,0,creditNoteId}'
    ='cn_dev532_equivalent_prerequisite',
  'the dispatch snapshot reports eligibility together with the exact equivalent provider credit');
select is((select provider_credit->>'creditNoteId' from private.session_billing_credit_prerequisites(
  md5('dev532-reversed-replacement')::uuid)),'cn_dev532_equivalent_prerequisite',
  'the worker checks the actual effective Stripe credit for the reviewed original line');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from public.get_admin_agent_billing_credit_holds(
  array[md5('dev532-reversed-replacement')::uuid])),0::bigint,
  'the receipt agrees that the equivalent issued credit allows collection');
reset role;

update public.sessions_students set planned_absence=true,absence_billing_treatment='credit',is_credited=true
where id='a5320000-0000-4000-8000-000000000967';
insert into public.session_billing_adjustments(id,sessions_students_id,kind,status,reason_category,idempotency_key,
  depends_on_adjustment_id,next_attempt_at,admin_agent_billing_review)
values (md5('dev532-payable-original')::uuid,'a5320000-0000-4000-8000-000000000968','session_charge',
  'pending','approved_absence','dev532-payable-original','a5320000-0000-4000-8000-000000000982',now(),'{}');
select is(public.session_billing_credit_prerequisite_hold(md5('dev532-payable-original')::uuid),
  null::text,'a still-pending original credit has no reconciliation hold');
insert into public.sessions_staff(session_id,staff_id,type)
values ('a5320000-0000-4000-8000-000000000963','00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
insert into public.tutor_logs(id,session_id,created_by,logged_for_staff_id,session_type)
values (md5('dev532-payable-original-log')::uuid,'a5320000-0000-4000-8000-000000000963',
  '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','CLASS');
insert into public.tutor_logs_student_attendance(tutor_log_id,student_id,attended,was_trial,created_by)
values (md5('dev532-payable-original-log')::uuid,'a5320000-0000-4000-8000-000000000960',true,false,
  '00000000-0000-0000-0000-000000000001');
select is((select status::text from public.session_billing_adjustments
  where id='a5320000-0000-4000-8000-000000000982'),
  'superseded','recording attendance through Tutor Log supersedes the pending original credit');
select ok(public.session_billing_credit_prerequisite_hold(md5('dev532-payable-original')::uuid)
  like 'The original booking remains payable after its required credit was superseded.%','a payable original with a superseded credit holds its replacement');
select is((select count(*) from private.claim_session_billing_adjustments_matching(1,
  array[md5('dev532-payable-original')::uuid])),0::bigint,'a replacement cannot be collected alongside its payable original');
update public.session_billing_adjustments
set additional_dependency_id=depends_on_adjustment_id,depends_on_adjustment_id=null
where id=md5('dev532-payable-original')::uuid;
select is((select count(*) from private.claim_session_billing_adjustments_matching(1,
  array[md5('dev532-payable-original')::uuid])),0::bigint,
  'the payable test also holds collection when Tutor Log supersedes the former replacement credit');

set local role service_role;
select ok(public.session_billing_credit_prerequisite_hold(md5('dev532-payable-original')::uuid)
  like 'The original booking remains payable%','the ordinary billing worker can read the exact credit prerequisite');
reset role;

set local request.jwt.claims = '{"sub":"a5320000-0000-4000-8000-000000000971","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from public.get_admin_agent_billing_credit_holds(
  array[md5('dev532-payable-original')::uuid])),0::bigint,'a Student cannot read the staff billing hold');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select ok((select reason from public.get_admin_agent_billing_credit_holds(
  array[md5('dev532-payable-original')::uuid])) like 'The original booking remains payable%',
  'an AdminStaff receipt can show the exact dispatch hold');
reset role;

-- A waived original can have a newer payable line after the earlier credit was superseded.
insert into public.sessions (id,type, subject_id, billing_type, start_at,end_at,status)
select md5('dev532-successor-original-session')::uuid,type,subject_id,billing_type,start_at,end_at,status
from public.sessions where id='a5320000-0000-4000-8000-000000000963';
insert into public.sessions_students (id,session_id,student_id,planned_absence,absence_billing_treatment,is_credited)
values (md5('dev532-successor-original-booking')::uuid,md5('dev532-successor-original-session')::uuid,
  'a5320000-0000-4000-8000-000000000960',true,'credit',true);
insert into public.invoices(id,student_id,stripe_invoice_id,invoice_date,amount_due_cents,amount_paid_cents,currency,status)
values (md5('dev532-successor-invoice')::uuid,'a5320000-0000-4000-8000-000000000960',
  'in_dev532_successor_invoice',current_date,7100,7100,'AUD','paid');
insert into public.invoice_items(id,invoice_id,sessions_students_id,stripe_invoice_item_id,
  amount_cents,description,is_fee,is_subsidy,line_kind,session_id,student_id)
values (md5('dev532-successor-line')::uuid,md5('dev532-successor-invoice')::uuid,md5('dev532-successor-original-booking')::uuid,
  'ii_dev532_successor_line',7100,'Fictional successor charge',false,false,'session_charge',md5('dev532-successor-original-session')::uuid,
  'a5320000-0000-4000-8000-000000000960');
insert into public.invoices(id,student_id,stripe_invoice_id,invoice_date,amount_due_cents,amount_paid_cents,currency,status)
values (md5('dev532-previous-original-invoice')::uuid,'a5320000-0000-4000-8000-000000000960',
  'in_dev532_previous_original_invoice',current_date,6100,0,'AUD','void');
insert into public.invoice_items(id,invoice_id,sessions_students_id,stripe_invoice_item_id,
  amount_cents,description,is_fee,is_subsidy,line_kind,session_id,student_id,deleted_at)
values (md5('dev532-previous-original-line')::uuid,md5('dev532-previous-original-invoice')::uuid,md5('dev532-successor-original-booking')::uuid,
  'ii_dev532_previous_original_line',6100,'Fictional voided charge',false,false,'session_charge',md5('dev532-successor-original-session')::uuid,
  'a5320000-0000-4000-8000-000000000960',now());
insert into public.session_billing_adjustments(id,sessions_students_id,kind,status,source_invoice_item_id,
  amount_cents,currency,reason_category,idempotency_key)
values (md5('dev532-superseded-earlier-credit')::uuid,md5('dev532-successor-original-booking')::uuid,'credit_note',
  'superseded',md5('dev532-previous-original-line')::uuid,6100,'AUD','approved_absence','dev532-superseded-earlier-credit');
insert into public.session_billing_adjustments(id,sessions_students_id,kind,status,reason_category,idempotency_key,
  depends_on_adjustment_id,next_attempt_at)
values (md5('dev532-successor-replacement')::uuid,'a5320000-0000-4000-8000-000000000968','session_charge',
  'pending','approved_absence','dev532-successor-replacement',md5('dev532-superseded-earlier-credit')::uuid,now());
select ok(public.session_billing_credit_prerequisite_hold(md5('dev532-successor-replacement')::uuid)
  like 'The current original charge still requires credit.%','a superseded lower credit cannot release a replacement while the newer charge needs credit');
select is((select count(*) from private.claim_session_billing_adjustments_matching(1,
  array[md5('dev532-successor-replacement')::uuid])),0::bigint,'the newest original charge holds replacement dispatch');

-- A previously supported source can change status after replacement approval
-- but before the required credit worker saves its provider command.
update public.session_billing_adjustments set status='pending',source_invoice_item_id=md5('dev532-successor-line')::uuid,amount_cents=7100
where id=md5('dev532-superseded-earlier-credit')::uuid;
update public.invoices set status='uncollectible' where id=md5('dev532-successor-invoice')::uuid;
select is(public.enqueue_session_billing_adjustment(md5('dev532-successor-original-booking')::uuid,null,'system_reconciliation'),
  null::uuid,'native revalidation supersedes the previously eligible and never-issued credit');
select is((select status::text from public.session_billing_adjustments where id=md5('dev532-superseded-earlier-credit')::uuid),
  'superseded','the changed invoice keeps the previously approved credit in history');
select is(public.get_session_billing_credit_dispatch(md5('dev532-successor-replacement')::uuid)->>'hold',
  'The original invoice is uncollectible. Review Billing Adjustments before collecting the replacement charge.',
  'an uncollectible original continues to hold the dependent replacement');
select is((select count(*) from private.claim_session_billing_adjustments_matching(1,
  array[md5('dev532-successor-replacement')::uuid])),0::bigint,'the uncollectible original cannot reach provider dispatch');
update public.invoices set status='disputed' where id=md5('dev532-successor-invoice')::uuid;
select is((select reason from public.get_admin_agent_billing_credit_holds(array[md5('dev532-successor-replacement')::uuid])),
  'The original invoice is disputed. Review Billing Adjustments before collecting the replacement charge.',
  'a disputed original appears as held on the exact adjustment receipt');
select is((select count(*) from private.claim_session_billing_adjustments_matching(1,
  array[md5('dev532-successor-replacement')::uuid])),0::bigint,'the disputed original cannot reach provider dispatch');
update public.invoices set status='paid' where id=md5('dev532-successor-invoice')::uuid;
update public.session_billing_adjustments set source_invoice_item_id=md5('dev532-previous-original-line')::uuid,amount_cents=6100
where id=md5('dev532-superseded-earlier-credit')::uuid;

insert into public.credit_notes (invoice_id,stripe_credit_note_id,amount_cents,currency,status,source_invoice_item_id)
values (md5('dev532-successor-invoice')::uuid,'cn_dev532_successor_credit',7100,'AUD','issued',md5('dev532-successor-line')::uuid);
select is(public.get_session_billing_credit_dispatch(md5('dev532-successor-replacement')::uuid)#>>'{credits,0,creditNoteId}',
  'cn_dev532_successor_credit','a sufficient provider credit for the current line releases the replacement');

-- The completed credit is valid while its booking remains waived. Native
-- attendance can subsequently restore the charge without voiding that credit.
update public.session_billing_adjustments
set status='succeeded',source_invoice_item_id=md5('dev532-successor-line')::uuid,amount_cents=7100
where id=md5('dev532-superseded-earlier-credit')::uuid;
update public.credit_notes set billing_adjustment_id=md5('dev532-superseded-earlier-credit')::uuid
where stripe_credit_note_id='cn_dev532_successor_credit';
update public.credit_notes set amount_cents=7000 where stripe_credit_note_id='cn_dev532_successor_credit';
select ok(public.session_billing_credit_prerequisite_hold(md5('dev532-successor-replacement')::uuid)
  like 'The current original charge still requires credit.%','a linked short credit cannot release a full replacement charge');
select is(public.get_session_billing_credit_dispatch(md5('dev532-successor-replacement')::uuid)->'credits','[]'::jsonb,
  'short credit evidence is withheld from the dispatch worker');
select is((select count(*) from private.claim_session_billing_adjustments_matching(1,
  array[md5('dev532-successor-replacement')::uuid])),0::bigint,'a linked short credit blocks the normal charge queue');
update public.credit_notes set amount_cents=7100,currency='USD' where stripe_credit_note_id='cn_dev532_successor_credit';
select ok(public.session_billing_credit_prerequisite_hold(md5('dev532-successor-replacement')::uuid)
  like 'The current original charge still requires credit.%','a linked credit in the wrong currency cannot release the replacement');
update public.credit_notes set currency='AUD',source_invoice_item_id=md5('dev532-previous-original-line')::uuid
where stripe_credit_note_id='cn_dev532_successor_credit';
select ok(public.session_billing_credit_prerequisite_hold(md5('dev532-successor-replacement')::uuid)
  like 'The current original charge still requires credit.%','a linked credit for another source line cannot release the replacement');
update public.credit_notes set source_invoice_item_id=md5('dev532-successor-line')::uuid
where stripe_credit_note_id='cn_dev532_successor_credit';
select is(public.session_billing_credit_prerequisite_hold(md5('dev532-successor-replacement')::uuid),
  null::text,'a completed issued credit authorizes the replacement while the original remains waived');
insert into public.sessions_staff(session_id,staff_id,type)
values (md5('dev532-successor-original-session')::uuid,'00000000-0000-0000-0000-000000000010','MAIN_TUTOR');
insert into public.tutor_logs(id,session_id,created_by,logged_for_staff_id,session_type)
values (md5('dev532-successor-original-log')::uuid,md5('dev532-successor-original-session')::uuid,
  '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','CLASS');
insert into public.tutor_logs_student_attendance(tutor_log_id,student_id,attended,was_trial,created_by)
values (md5('dev532-successor-original-log')::uuid,'a5320000-0000-4000-8000-000000000960',true,false,
  '00000000-0000-0000-0000-000000000001');
select ok(exists (select 1 from public.session_billing_adjustments where kind='restoration_charge' and status='pending'
  and sessions_students_id=md5('dev532-successor-original-booking')::uuid),
  'native attendance queues restoration while the earlier credit remains issued');
select is((select status::text from public.credit_notes where stripe_credit_note_id='cn_dev532_successor_credit'),
  'issued','native attendance preserves the completed credit instrument');
select ok(public.get_session_billing_credit_dispatch(md5('dev532-successor-replacement')::uuid)->>'hold'
  like 'The original booking is payable again despite its earlier credit.%','deferred finalization sees the changed obligation');
select is(public.get_session_billing_credit_dispatch(md5('dev532-successor-replacement')::uuid)->'credits',
  '[]'::jsonb,'the old issued credit is excluded from the current collection evidence');
select is((select count(*) from private.claim_session_billing_adjustments_matching(1,
  array[md5('dev532-successor-replacement')::uuid])),0::bigint,'a completed old credit cannot release the replacement claim');
update public.session_billing_adjustments
set status='processing',admin_agent_billing_review='{}'
where id=md5('dev532-successor-replacement')::uuid;
select throws_ok($$select public.get_admin_agent_billing_dispatch(md5('dev532-successor-replacement')::uuid)$$,
  'PT409','The original booking is payable again despite its earlier credit. Review Billing Adjustments before collecting the replacement charge.',
  'reviewed collection also blocks on the restored original charge');

insert into public.invoices(id,student_id,stripe_invoice_id,invoice_date,amount_due_cents,amount_paid_cents,currency,status)
values (md5('dev532-issued-restoration')::uuid,'a5320000-0000-4000-8000-000000000960',
  'in_dev532_issued_restoration',current_date,7100,7100,'AUD','paid');
insert into public.invoice_items(id,invoice_id,sessions_students_id,stripe_invoice_item_id,amount_cents,
  description,is_fee,is_subsidy,line_kind,session_id,student_id,restores_credit_note_id)
select md5('dev532-issued-restoration-line')::uuid,md5('dev532-issued-restoration')::uuid,
  md5('dev532-successor-original-booking')::uuid,'ii_dev532_issued_restoration',7100,'Fictional restoration',
  false,false,'restoration_charge',md5('dev532-successor-original-session')::uuid,
  'a5320000-0000-4000-8000-000000000960',credit.id
from public.credit_notes credit where credit.stripe_credit_note_id='cn_dev532_successor_credit';
update public.session_billing_adjustments set status='succeeded'
where sessions_students_id=md5('dev532-successor-original-booking')::uuid and kind='restoration_charge';
select ok(public.get_session_billing_credit_dispatch(md5('dev532-successor-replacement')::uuid)->>'hold'
  like 'The original booking is payable again despite its earlier credit.%','deferred finalization still holds after issuance of the restoration');
select throws_ok($$select public.get_admin_agent_billing_dispatch(md5('dev532-successor-replacement')::uuid)$$,
  'PT409','The original booking is payable again despite its earlier credit. Review Billing Adjustments before collecting the replacement charge.',
  'reviewed collection still holds after issuance of the restoration');
select is((select status::text from public.credit_notes where stripe_credit_note_id='cn_dev532_successor_credit'),
  'issued','the old provider credit remains in financial history after restoration');

-- The receipt retains a completed worker hold even without an invoice
-- reference, including a provider-only change not yet in the local mirror.
update public.session_billing_adjustments set status='failed',
  admin_agent_billing_review=null,deferred_invoice_attempt='{"generation":1}',reviewed_stripe_invoice_id=null
where id=md5('dev532-successor-replacement')::uuid;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
set local role authenticated;
select ok((select reason from public.get_admin_agent_billing_credit_holds(
  array[md5('dev532-successor-replacement')::uuid]))
  like 'The original booking is payable again despite its earlier credit.%','the receipt retains the live hold reason on a failed deferred charge');
reset role;

update public.session_billing_adjustments
set last_error='A required Stripe credit changed. Review Billing Adjustments before collecting the replacement charge.'
where id=md5('dev532-reversed-replacement')::uuid;
update public.session_billing_adjustments
set status='failed',admin_agent_billing_review=null,deferred_invoice_attempt=null,reviewed_stripe_invoice_id=null
where id=md5('dev532-reversed-replacement')::uuid;
set local role authenticated;
select is((select reason from public.get_admin_agent_billing_credit_holds(array[md5('dev532-reversed-replacement')::uuid])),
  'A required Stripe credit changed. Review Billing Adjustments before collecting the replacement charge.',
  'the receipt preserves the saved provider-only hold when the local mirror has no hold');
reset role;

alter table public.session_billing_adjustments disable trigger set_updated_at_session_billing_adjustments;
update public.session_billing_adjustments
set status='processing', attempt_count=max_attempts, updated_at=now()-interval '31 minutes',
  deferred_invoice_attempt='{"generation":0,"stripeInvoiceId":"in_dev532_final_lease"}'
where id=md5('dev532-reversed-replacement')::uuid;
alter table public.session_billing_adjustments enable trigger set_updated_at_session_billing_adjustments;
select is((select count(*) from public.claim_session_billing_adjustments_by_ids(
  array[md5('dev532-reversed-replacement')::uuid])),0::bigint,
  'an expired final attempt is never claimed again for dispatch');
select is((select status::text from public.session_billing_adjustments
  where id=md5('dev532-reversed-replacement')::uuid),'failed',
  'an expired final attempt moves to explicit reconciliation');
select ok((select last_error like 'The final billing attempt expired.%'
    and deferred_invoice_attempt->>'stripeInvoiceId'='in_dev532_final_lease'
  from public.session_billing_adjustments where id=md5('dev532-reversed-replacement')::uuid),
  'the reconciliation status preserves the exact saved provider reference');

-- With both prior invoices void, native attendance still makes this original payable.
update public.invoices set status='void',amount_paid_cents=0
where id in (md5('dev532-successor-invoice')::uuid,md5('dev532-issued-restoration')::uuid);
update public.tutor_logs_student_attendance set attended=true
where tutor_log_id=md5('dev532-successor-original-log')::uuid;
select ok(exists (select 1 from public.session_billing_adjustments where kind='session_charge' and status='pending'
  and sessions_students_id=md5('dev532-successor-original-booking')::uuid),'native attendance queues the original charge even without a live invoice line');
select ok(public.get_session_billing_credit_dispatch(md5('dev532-successor-replacement')::uuid)->>'hold'
  like 'The original booking is payable again despite its earlier credit.%','the replacement also holds when re-billing has no live original invoice');
update public.session_billing_adjustments set status='processing',admin_agent_billing_review='{}'
where id=md5('dev532-successor-replacement')::uuid;
select throws_ok($$select public.get_admin_agent_billing_dispatch(md5('dev532-successor-replacement')::uuid)$$,
  'PT409','The original booking is payable again despite its earlier credit. Review Billing Adjustments before collecting the replacement charge.',
  'reviewed collection also holds when the original re-billing has no current invoice');


insert into public.subjects(id,name) values (md5('dev532-warning-other-subject')::uuid,'Fictional Warning Other Subject');
insert into public.classes(id,subject_id,cohort_label,day_of_week,start_time,end_time,status,session_type,session_start_date,session_end_date)
values (md5('dev532-warning-target-class')::uuid,'a5320000-0000-4000-8000-000000000167','Fictional Target Class',
  1,'10:00','11:00','ACTIVE','CLASS',current_date,current_date+40),
 (md5('dev532-warning-student-class')::uuid,'a5320000-0000-4000-8000-000000000167','Fictional Same Subject Class',
  1,'10:30','11:30','ACTIVE','CLASS',current_date,current_date+40),
 (md5('dev532-warning-staff-class')::uuid,md5('dev532-warning-other-subject')::uuid,'Fictional Other Staff Class',
  1,'10:30','11:30','ACTIVE','CLASS',current_date,current_date+40);
insert into public.students(id,first_name,last_name,status)
values (md5('dev532-warning-student')::uuid,'Fictional','Warnings Student','ACTIVE');
insert into public.staff(id,first_name,last_name,role,status,availability_monday)
values (md5('dev532-warning-staff')::uuid,'Fictional','Warnings Staff','TUTOR','ACTIVE',false);
insert into public.sessions(id,class_id,type,subject_id,start_at,end_at,status)
values (md5('dev532-warning-target-session')::uuid,md5('dev532-warning-target-class')::uuid,'CLASS',
  'a5320000-0000-4000-8000-000000000167',now()+interval '15 days',now()+interval '15 days 1 hour','ACTIVE');
insert into public.classes_students(id,class_id,student_id,enrolled_at)
values (gen_random_uuid(),md5('dev532-warning-student-class')::uuid,md5('dev532-warning-student')::uuid,now()-interval '1 day');
insert into public.classes_staff(id,class_id,staff_id,assigned_at,assigned_by)
values (gen_random_uuid(),md5('dev532-warning-staff-class')::uuid,md5('dev532-warning-staff')::uuid,now()-interval '1 day',
 '00000000-0000-0000-0000-000000000001');
set local role authenticated;
select ok(pg_temp.propose('enrolment conflict disclosure','enrol_admin_student',md5('dev532-warning-target-class')::uuid,
  jsonb_build_object('student_id',md5('dev532-warning-student')::uuid,
    'effective_date',(select (start_at at time zone 'Australia/Adelaide')::date from public.sessions
      where id=md5('dev532-warning-target-session')::uuid))) is not null,'review an enrolment with the ordinary same-subject and clash warnings');
select ok((select domain_review->'placementWarnings' from public.admin_agent_write_proposals
  where thread_id=md5('enrolment conflict disclosure')::uuid) @> '[{"sameSubject":true,"timeConflict":true}]'::jsonb,
  'the student review binds both warning facts');
select is(pg_temp.decide('enrolment conflict disclosure'),'applied','the ordinary warnings still allow an operator to approve');
select is((select domain_review#>>'{subjectLink,effect}' from public.admin_agent_write_proposals
  where thread_id=md5('enrolment conflict disclosure')::uuid),'Retain the existing Student Subject link.',
  'review binds the already linked Student Subject');

insert into public.students(id,first_name,last_name,status)
values (md5('dev532-new-subject-student')::uuid,'Fictional','New Subject Student','ACTIVE');
select ok(pg_temp.propose('enrolment adds new persistent subject','enrol_admin_student',md5('dev532-warning-target-class')::uuid,
  jsonb_build_object('student_id',md5('dev532-new-subject-student')::uuid,
    'effective_date',(select (start_at at time zone 'Australia/Adelaide')::date from public.sessions
      where id=md5('dev532-warning-target-session')::uuid))) is not null,'review a future start without a prior Subject');
select ok((select domain_review#>>'{subjectLink,effect}' from public.admin_agent_write_proposals
  where thread_id=md5('enrolment adds new persistent subject')::uuid) like 'Add the Subject to the Student’s linked Subjects now.%',
  'disclose the immediate and persistent native Subject link');
select is(pg_temp.decide('enrolment adds new persistent subject'),'applied','the future enrolment and reviewed link apply once');
select ok(exists(select 1 from public.students_subjects where student_id=md5('dev532-new-subject-student')::uuid
  and subject_id='a5320000-0000-4000-8000-000000000167'),
  'the Student Subject link exists before the effective Class start');
select ok(exists(select 1 from public.classes_students where student_id=md5('dev532-new-subject-student')::uuid
  and class_id=md5('dev532-warning-target-class')::uuid and enrolled_at>now()),
  'the reviewed linked Subject and future Class interval have separate boundaries');
select ok(pg_temp.propose('staff warning and subject access','add_admin_class_staff',md5('dev532-warning-target-class')::uuid,
  jsonb_build_object('staff_id',md5('dev532-warning-staff')::uuid,'effective_date',(now() at time zone 'Australia/Adelaide')::date))
  is not null,'prepare a Staff start with ordinary availability and clash warnings');
select is((select domain_review#>>'{staffingConflicts,0,classId}' from public.admin_agent_write_proposals
  where thread_id=md5('staff warning and subject access')::uuid),md5('dev532-warning-staff-class')::uuid::text,
  'the staff review binds the overlapping Class');
select is((select domain_review->'unavailableDays' from public.admin_agent_write_proposals
  where thread_id=md5('staff warning and subject access')::uuid),'["Monday"]'::jsonb,'the review discloses ordinary Staff unavailability');
select ok((select domain_review#>>'{subjectAccess,effect}' from public.admin_agent_write_proposals
  where thread_id=md5('staff warning and subject access')::uuid) like 'Add a Staff Subject link%',
  'the new persistent Subject permission is reviewed explicitly');
select is(pg_temp.decide('staff warning and subject access'),'applied','the ordinary Staff warnings permit approval');
select ok(exists(select 1 from public.staff_subjects where staff_id=md5('dev532-warning-staff')::uuid
  and subject_id='a5320000-0000-4000-8000-000000000167'),'native staffing creates only the reviewed Subject link');

update public.classes_staff set unassigned_at=now()+interval '20 days'
where class_id=md5('dev532-warning-target-class')::uuid and staff_id=md5('dev532-warning-staff')::uuid;
insert into public.classes_staff(id,class_id,staff_id,assigned_at,assigned_by)
values (gen_random_uuid(),md5('dev532-warning-target-class')::uuid,md5('dev532-warning-staff')::uuid,
  now()+interval '30 days','00000000-0000-0000-0000-000000000001');
insert into public.students(id,first_name,last_name,status)
values (md5('dev532-disjoint-coverage-student')::uuid,'Fictional','Disjoint Coverage Student','ACTIVE');
select ok(pg_temp.propose('independent current Staff coverage','add_admin_session_student',md5('dev532-warning-target-session')::uuid,
  jsonb_build_object('person_id',md5('dev532-disjoint-coverage-student')::uuid)) is not null,
  'a disjoint future Staff interval cannot hold a Student add covered by an existing current interval');
select is(pg_temp.decide('independent current Staff coverage'),'applied','add the Student through the existing Session workflow');
reset role;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
set local role authenticated;
select ok(pg_temp.propose('wall clock expiry','create_admin_staff',null,
  '{"profile":{"first_name":"Fictional","last_name":"Wall Clock Expiry"}}') is not null,
  'make a fictional pending Staff proposal');
reset role;
update public.admin_agent_write_proposals set expires_at=clock_timestamp()+interval '50 milliseconds'
where thread_id=md5('wall clock expiry')::uuid;
select pg_sleep(0.1);
set local role authenticated;
select is(pg_temp.decide('wall clock expiry'),'expired','an approval expiring within an open transaction cannot apply');
select is((select count(*) from public.staff where last_name='Wall Clock Expiry'),0::bigint,'expired approval makes no Staff write');
reset role;

insert into public.students(id,first_name,last_name,status)
values (md5('dev532-partial-credit-student')::uuid,'Fictional','Partial Credit Student','ACTIVE');
insert into public.subjects(id,name)
values (md5('dev532-partial-credit-subject')::uuid,'Fictional Partial Credit Subject');
insert into public.classes(id,subject_id,cohort_label,day_of_week,start_time,end_time,status,session_type,session_start_date,session_end_date)
values (md5('dev532-partial-credit-class')::uuid,md5('dev532-partial-credit-subject')::uuid,'Fictional Replacement Class',
  1,'10:00','11:00','ACTIVE','CLASS',current_date,current_date+40);
insert into public.sessions(id,type,subject_id,billing_type,start_at,end_at,status)
values (md5('dev532-partial-credit-session')::uuid,'DRAFTING',md5('dev532-partial-credit-subject')::uuid,'DRAFTING',
  now()+interval '17 days',now()+interval '17 days 1 hour','ACTIVE');
insert into public.sessions(id,class_id,type,subject_id,billing_type,start_at,end_at,status)
values (md5('dev532-partial-credit-replacement-session')::uuid,md5('dev532-partial-credit-class')::uuid,
  'CLASS',md5('dev532-partial-credit-subject')::uuid,'CLASS',now()+interval '18 days',now()+interval '18 days 1 hour','ACTIVE');
insert into public.sessions_students(id,session_id,student_id)
values (md5('dev532-partial-credit-booking')::uuid,md5('dev532-partial-credit-session')::uuid,md5('dev532-partial-credit-student')::uuid);
insert into public.invoices(id,student_id,stripe_invoice_id,invoice_date,amount_due_cents,amount_paid_cents,currency,status)
values (md5('dev532-partial-credit-invoice')::uuid,md5('dev532-partial-credit-student')::uuid,'in_dev532_partial_credit',
  current_date,7100,7100,'AUD','paid');
insert into public.invoice_items(id,invoice_id,sessions_students_id,stripe_invoice_item_id,amount_cents,
  description,is_subsidy,is_fee,line_kind,session_id,student_id)
values (md5('dev532-partial-credit-line')::uuid,md5('dev532-partial-credit-invoice')::uuid,md5('dev532-partial-credit-booking')::uuid,
  'ii_dev532_partial_credit',7100,'Fictional original charge',false,false,'session_charge',
  md5('dev532-partial-credit-session')::uuid,md5('dev532-partial-credit-student')::uuid);
insert into public.credit_notes(invoice_id,stripe_credit_note_id,amount_cents,currency,status,source_invoice_item_id)
values (md5('dev532-partial-credit-invoice')::uuid,'cn_dev532_partial_credit',7000,'AUD','issued',md5('dev532-partial-credit-line')::uuid);

create function pg_temp.propose_credit_fixture(p_name text,p_treatment text,p_replacement boolean)
returns uuid language sql as $$
  select pg_temp.propose(p_name,'log_admin_student_absence',md5('dev532-partial-credit-student')::uuid,
    jsonb_build_object('notice',case when p_treatment='credit' then 'extended' else 'late' end,
      'operations',jsonb_build_array(jsonb_build_object(
        'original_sessions_students_id',md5('dev532-partial-credit-booking')::uuid,'billing_treatment',p_treatment,
        'target_session_id',case when p_replacement then md5('dev532-partial-credit-replacement-session')::uuid end))));
$$;

set local role authenticated;
select throws_ok($$select pg_temp.propose_credit_fixture('short existing credit before replacement','credit',true)$$,
  'PT422',format('The existing credit does not cover the reviewed invoice charge. Review the invoice at /invoices/%s before changing the booking.',
    md5('dev532-partial-credit-invoice')::uuid),'hold the unpaid portion of an already credited original before paid replacement');
reset role;
update public.credit_notes set amount_cents=7100 where stripe_credit_note_id='cn_dev532_partial_credit';
set local role authenticated;
select throws_ok($$select pg_temp.propose_credit_fixture('unbound existing full credit before replacement','credit',true)$$,
  'PT422',format('The original already has a credit. Review it at /invoices/%s before booking a paid replacement in Session Details at /sessions/%s.',
    md5('dev532-partial-credit-invoice')::uuid,md5('dev532-partial-credit-session')::uuid),
  'hand off an existing credit that cannot be bound by the normal paid replacement path');
select ok(pg_temp.propose_credit_fixture('full credit with no paid replacement','credit',false) is not null,
  'review the existing full credit for an ordinary absence without a paid replacement');
select is((select domain_review#>>'{affectedSessions,0,originalBilling,creditedAmountCents}' from public.admin_agent_write_proposals
  where thread_id=md5('full credit with no paid replacement')::uuid),'7100','show the actual existing credit amount');
reset role;
update public.invoices set status='uncollectible' where id=md5('dev532-partial-credit-invoice')::uuid;
set local role authenticated;
select throws_ok($$select pg_temp.propose_credit_fixture('keep uncollectible charge','charge',false)$$,
  'PT422',format('This assignment is on an invoice with status uncollectible. Review the invoice at /invoices/%s before changing the booking.',
    md5('dev532-partial-credit-invoice')::uuid),'the uncollectible invoice is disclosed before any absence or billing write');
reset role;
update public.invoices set status='disputed' where id=md5('dev532-partial-credit-invoice')::uuid;
set local role authenticated;
select throws_ok($$select pg_temp.propose_credit_fixture('keep disputed charge','charge',false)$$,
  'PT422',format('This assignment is on an invoice with status disputed. Review the invoice at /invoices/%s before changing the booking.',
    md5('dev532-partial-credit-invoice')::uuid),'a disputed invoice is not treated as an unbilled original');
select is((select planned_absence from public.sessions_students where id=md5('dev532-partial-credit-booking')::uuid),
  false,'the existing invoice hold does not mark the original absent');
select is((select count(*) from public.sessions_students where session_id=md5('dev532-partial-credit-replacement-session')::uuid
  and student_id=md5('dev532-partial-credit-student')::uuid),0::bigint,'existing credit handoffs do not add the replacement');
select is((select count(*) from public.session_billing_adjustments where sessions_students_id=md5('dev532-partial-credit-booking')::uuid),
  0::bigint,'pre-proposal billing handoffs enqueue no invoice adjustments');
reset role;

select * from finish();
rollback;
