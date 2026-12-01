begin;
select plan(33);

insert into auth.users(id) values
  ('54600000-0000-4000-8000-000000000001'),
  ('54600000-0000-4000-8000-000000000002'),
  ('54600000-0000-4000-8000-000000000003');
insert into public.staff(id,user_id,first_name,last_name,role,status) values
  ('54600000-0000-4000-8000-000000000011','54600000-0000-4000-8000-000000000001','Alice','Workbook','ADMINSTAFF','ACTIVE'),
  ('54600000-0000-4000-8000-000000000012','54600000-0000-4000-8000-000000000002','Bob','Workbook','ADMINSTAFF','ACTIVE'),
  ('54600000-0000-4000-8000-000000000013','54600000-0000-4000-8000-000000000003','Charlie','Workbook','TUTOR','ACTIVE');
insert into public.notes_folders (id,name,created_by) values (
  '54600000-0000-4000-8000-000000000030','Term planning','54600000-0000-4000-8000-000000000011'
);

create function pg_temp.workbook() returns jsonb language sql as $$
  select public.read_workspace_workbook('54600000-0000-4000-8000-000000000020');
$$;

create function pg_temp.change(request_number integer, change jsonb) returns jsonb language sql as $$
  select public.patch_workspace_workbook(
    '54600000-0000-4000-8000-000000000020',
    ('54600000-0000-4000-8000-' || lpad(request_number::text,12,'0'))::uuid,
    change
  );
$$;

create function pg_temp.cells(request_number integer, changes jsonb) returns jsonb language sql as $$
  select pg_temp.change(request_number,jsonb_build_object(
    'type','edit-cells','sheetId',pg_temp.workbook()#>>'{sheets,0,id}','changes',changes
  ));
$$;

select set_config('request.jwt.claims','{"sub":"54600000-0000-4000-8000-000000000001","role":"authenticated"}',true);
set local role authenticated;

select public.create_workspace_workbook('54600000-0000-4000-8000-000000000020','Planning',
  '54600000-0000-4000-8000-000000000030');
select is(public.create_workspace_workbook(
  '54600000-0000-4000-8000-000000000020','Planning','54600000-0000-4000-8000-000000000030'
)->>'id','54600000-0000-4000-8000-000000000020','creation with the same identity and body is idempotent');
select is(pg_temp.workbook()#>>'{sheets,0,name}','Sheet 1','a workbook opens with its first sheet');
select is(pg_temp.workbook()#>>'{sheets,0,cells}','[]','a blank workbook does not contain unnecessary empty-cell records');
select is(pg_temp.cells(101,'[{"row":1,"column":1,"input":"Original","expectedVersion":0}]')#>>'{cells,0,input}',
  'Original','a conditional patch saves authored cell input');

select set_config('request.jwt.claims','{"sub":"54600000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select is(pg_temp.cells(102,'[{"row":1,"column":2,"input":"Peer","expectedVersion":0}]')->>'status',
  'saved','a second staff member can save another cell from the same old snapshot');

select set_config('request.jwt.claims','{"sub":"54600000-0000-4000-8000-000000000001","role":"authenticated"}',true);
create temporary table workbook_conflict as select pg_temp.cells(103,'[
  {"row":1,"column":1,"input":"Stale","expectedVersion":0},
  {"row":1,"column":3,"input":"Should not commit","expectedVersion":0}
]') as body;
select is((select body->>'reason' from workbook_conflict),'cells','a same-cell stale patch reports a conflict');
select is((select body#>>'{cells,0,input}' from workbook_conflict),'Original','a cell conflict returns the current value');
select is(pg_temp.workbook()#>>'{sheets,0,cells,1,input}','Peer','the independent change persists');
select is(jsonb_array_length(pg_temp.workbook()#>'{sheets,0,cells}')::text,'2','a conflicted batch applies none of its cells');
select is(pg_temp.cells(101,'[{"row":1,"column":1,"input":"Original","expectedVersion":0}]')->>'revision',
  '2','retry returns the original saved revision after a peer commit');
select is(pg_temp.workbook()->>'revision','3','a successful retry does not advance the workbook');
select throws_ok($$select pg_temp.cells(101,'[{"row":1,"column":1,"input":"Changed","expectedVersion":0}]')$$,
  '22023','Workbook request key reused','a successful key cannot be reused with a new request');

select is(pg_temp.cells(104,'[{"row":1,"column":1,"input":null,"expectedVersion":2}]')#>>'{cells,0,version}',
  '4','clearing a cell writes its new version');
select is(pg_temp.workbook()#>>'{sheets,0,cells,0,input}',null,'the cleared value stays cleared');
select is(pg_temp.cells(105,'[{"row":1,"column":1,"input":"Stale fill","expectedVersion":0}]')#>>'{cells,0,version}',
  '4','a stale untouched-cell expectation cannot recreate cleared content');

select is(pg_temp.change(106,'{"type":"add-sheet","name":"Plan","expectedStructureRevision":1}')->>'status',
  'saved','an editor can add another sheet');
select is(pg_temp.change(107,'{"type":"rename","title":"Stale title","expectedStructureRevision":1}')->>'reason',
  'structure','a structure change uses a separate optimistic revision');
select throws_ok($$select pg_temp.change(108,'{"type":"add-sheet","name":"PLAN","expectedStructureRevision":2}')$$,
  '23505',null,'sheet names are unique regardless of case');
select throws_ok($$select pg_temp.change(109,'{"type":"add-sheet","name":"Invalid [sheet]","expectedStructureRevision":2}')$$,
  '23514',null,'Excel-incompatible sheet names cannot be saved');
select is(pg_temp.cells(110,'[{"row":1,"column":1,"input":"=Plan!A1","expectedVersion":4}]')#>>'{cells,0,input}',
  '=Plan!A1','the workbook persists authored formulas as entered');
select throws_ok($$select pg_temp.change(111,jsonb_build_object(
  'type','rename-sheet','sheetId',pg_temp.workbook()#>>'{sheets,1,id}','name','Changed','expectedStructureRevision',2
))$$,'23514','Clear workbook formulas before renaming or deleting a sheet','renaming cannot silently invalidate authored references');
select throws_ok($$select pg_temp.change(112,jsonb_build_object(
  'type','delete-sheet','sheetId',pg_temp.workbook()#>>'{sheets,1,id}','expectedStructureRevision',2
))$$,'23514','Clear workbook formulas before renaming or deleting a sheet','deleting cannot silently invalidate authored references');
select is(pg_temp.change(113,'{"type":"rename","title":"Next term","expectedStructureRevision":2}')->>'status',
  'saved','renaming the workbook independently preserves formulas');

select throws_ok($$delete from public.notes_folders
  where id='54600000-0000-4000-8000-000000000030'$$,
  '23514','Folder contains workbooks','retiring a folder cannot strand an active workbook');
select is(pg_temp.change(114,'{"type":"trash","expectedStructureRevision":3}')->>'status',
  'saved','trash archives the workbook');
delete from public.notes_folders where id='54600000-0000-4000-8000-000000000030';
select is(pg_temp.change(115,'{"type":"restore","expectedStructureRevision":4}')->>'status',
  'saved','restoring after folder retirement succeeds');
select is(pg_temp.workbook()->>'folderId',null,'a restored workbook goes to Files root if its folder retired');
select is(pg_temp.workbook()#>>'{sheets,0,cells,0,input}','=Plan!A1','trash and restore preserve the original formula');

select set_config('realtime.topic','workspace-workbook:54600000-0000-4000-8000-000000000020',true);
select is((select (payload - 'id')::text from realtime.messages where topic=(select realtime.topic())
    and event='changed' and private and payload->>'revision'='2'),
  '{"revision": 2}','AdminStaff receive the committed revision without workbook contents');
select throws_ok($$insert into realtime.messages(topic,event,payload,extension,private)
  values('workspace-workbook:54600000-0000-4000-8000-000000000020','changed','{}','broadcast',true)$$,
  '42501',null,'an AdminStaff browser cannot impersonate workbook broadcasts');
select throws_ok($$update public.workspace_workbooks set title='Bypass'
  where id='54600000-0000-4000-8000-000000000020'$$,'42501',null,'direct writes cannot bypass conditional saves');

select set_config('request.jwt.claims','{"sub":"54600000-0000-4000-8000-000000000003","role":"authenticated"}',true);
select throws_ok($$select pg_temp.workbook()$$,'42501',null,'a tutor cannot read workbook contents');
select is((select count(*)::text from realtime.messages where topic=(select realtime.topic()) and event='changed'),
  '0','a tutor cannot receive workbook broadcasts');

select * from finish();
rollback;
