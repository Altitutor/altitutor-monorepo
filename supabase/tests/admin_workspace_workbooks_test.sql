begin;
select plan(82);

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
    'type','edit-cells','sheetId',pg_temp.workbook()#>>'{sheets,0,id}',
    'expectedGridRevision',(pg_temp.workbook()#>>'{sheets,0,gridRevision}')::bigint,'changes',changes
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

select is(pg_temp.workbook()#>>'{sheets,1,rowCount}','100','a new sheet starts with a navigable row count');
select is(pg_temp.workbook()#>>'{sheets,1,columnCount}','26','a new sheet starts with a navigable column count');
select is(pg_temp.change(120,jsonb_build_object(
  'type','edit-cells','sheetId',pg_temp.workbook()#>>'{sheets,1,id}','expectedGridRevision',1,
  'changes','[{"row":1,"column":1,"input":"4","expectedVersion":0},{"row":1,"column":2,"input":"5","expectedVersion":0}]'::jsonb
))->>'status','saved','authored values are present before inserting');
create temporary table workbook_insertion as select jsonb_build_object(
  'type','insert-axis','sheetId',pg_temp.workbook()#>>'{sheets,1,id}','axis','row','at',1,'count',1,
  'expectedWorkbookRevision',(pg_temp.workbook()->>'revision')::bigint,
  'expectedStructureRevision',(pg_temp.workbook()->>'structureRevision')::bigint,
  'formulas',jsonb_build_array(jsonb_build_object(
    'sheetId',pg_temp.workbook()#>>'{sheets,0,id}','row',1,'column',1,'input','=Plan!A2'))
) as body;
select throws_ok($$select pg_temp.change(121,body||jsonb_build_object('formulas',jsonb_build_array(jsonb_build_object(
  'sheetId',pg_temp.workbook()#>>'{sheets,1,id}','row',1,'column',1,'input','=1')))) from workbook_insertion$$,
  '22023','Workbook formula coordinates did not match','insertion cannot rewrite an existing non-formula input');
select is((select pg_temp.change(122,body)->>'status' from workbook_insertion),
  'saved','row insertion commits grid and formula changes together');
select is(pg_temp.workbook()#>>'{sheets,1,rowCount}','101','the inserted row expands the durable sheet extent');
select is(pg_temp.workbook()#>>'{sheets,1,cells,0,row}','2','an existing cell shifts down');
select is(pg_temp.workbook()#>>'{sheets,1,cells,1,input}','5','moving adjacent cells preserves both values');
select is(pg_temp.workbook()#>>'{sheets,0,cells,0,input}','=Plan!A2','a formula on another sheet follows the shifted cell');
select is((select pg_temp.change(122,body)->>'revision' from workbook_insertion),
  pg_temp.workbook()->>'revision','retrying the same insertion returns the first result');
select is(pg_temp.workbook()#>>'{sheets,1,rowCount}','101','retry does not insert a second row');
select is(pg_temp.change(123,jsonb_build_object(
  'type','edit-cells','sheetId',pg_temp.workbook()#>>'{sheets,1,id}','expectedGridRevision',1,
  'changes','[{"row":1,"column":1,"input":"Stale corner","expectedVersion":0}]'::jsonb
))->>'reason','structure','a coordinate edit from the old grid cannot overwrite the inserted row');
create temporary table workbook_column_insertion as select jsonb_build_object(
  'type','insert-axis','sheetId',pg_temp.workbook()#>>'{sheets,1,id}','axis','column','at',1,'count',2,
  'expectedWorkbookRevision',(pg_temp.workbook()->>'revision')::bigint,
  'expectedStructureRevision',(pg_temp.workbook()->>'structureRevision')::bigint,
  'formulas',jsonb_build_array(jsonb_build_object(
    'sheetId',pg_temp.workbook()#>>'{sheets,0,id}','row',1,'column',1,'input','=Plan!C2'))
) as body;
select is(pg_temp.cells(124,'[{"row":3,"column":1,"input":"Peer edit","expectedVersion":0}]')->>'status',
  'saved','editing another grid from a refreshed snapshot succeeds after an insertion');
select is(pg_temp.change(127,jsonb_build_object(
  'type','edit-cells','sheetId',pg_temp.workbook()#>>'{sheets,0,id}',
  'expectedGridRevision',(pg_temp.workbook()#>>'{sheets,0,gridRevision}')::bigint - 1,
  'changes','[{"row":5,"column":1,"input":"=Plan!A1","expectedVersion":0}]'::jsonb
))->>'reason','structure','insertion fences an unsubmitted formula on a different sheet');
select is((select pg_temp.change(125,body)->>'reason' from workbook_column_insertion),
  'structure','a peer cell edit fences a structurally correct but stale formula rewrite');
select is((select pg_temp.change(126,body||jsonb_build_object('expectedWorkbookRevision',
  (pg_temp.workbook()->>'revision')::bigint))->>'status' from workbook_column_insertion),
  'saved','a current snapshot can insert columns');
select is(pg_temp.workbook()#>>'{sheets,1,columnCount}','28','column extent persists across reads');
select is(pg_temp.workbook()#>>'{sheets,1,cells,0,column}','3','existing cells move right');
select is(pg_temp.workbook()#>>'{sheets,1,gridRevision}','3','each insertion advances the sheet coordinate revision');

create temporary table workbook_sheet_rename as select jsonb_build_object(
  'type','rename-sheet','sheetId',pg_temp.workbook()#>>'{sheets,1,id}','name','Bob''s Q4',
  'expectedWorkbookRevision',(pg_temp.workbook()->>'revision')::bigint,
  'expectedStructureRevision',(pg_temp.workbook()->>'structureRevision')::bigint,
  'formulas',jsonb_build_array(jsonb_build_object(
    'sheetId',pg_temp.workbook()#>>'{sheets,0,id}','row',1,'column',1,'input',format('=%L!C2','Bob''s Q4')))
) as body;
select is(pg_temp.cells(130,'[{"row":4,"column":1,"input":"Peer edit while renaming","expectedVersion":0}]')->>'status',
  'saved','a peer can edit cells while a rename is calculating');
select is((select pg_temp.change(131,body)->>'reason' from workbook_sheet_rename),'structure',
  'a peer edit prevents a stale rename and reference rewrite');
update workbook_sheet_rename set body = body || jsonb_build_object('expectedWorkbookRevision',(pg_temp.workbook()->>'revision')::bigint);
select throws_ok($$select pg_temp.change(132,body||jsonb_build_object('formulas',jsonb_build_array(jsonb_build_object(
  'sheetId',pg_temp.workbook()#>>'{sheets,1,id}','row',2,'column',3,'input','=1')))) from workbook_sheet_rename$$,
  '22023','Workbook formula coordinates did not match','rename cannot rewrite an existing non-formula input');
select throws_ok($$select pg_temp.change(133,body||'{"name":"Sheet 1"}'::jsonb) from workbook_sheet_rename$$,
  '23505',null,'renaming to an existing sheet name rejects the whole change');
select is(pg_temp.workbook()#>>'{sheets,0,cells,0,input}','=Plan!C2','a rejected rename does not rewrite a dependent cell');
select is((select pg_temp.change(134,body)->>'status' from workbook_sheet_rename),'saved',
  'a current rename can rewrite a dependent formula in the same transaction');
select is(pg_temp.workbook()#>>'{sheets,1,name}','Bob''s Q4','a quoted sheet name is persisted');
select is(pg_temp.workbook()#>>'{sheets,0,cells,0,input}',format('=%L!C2','Bob''s Q4'),
  'the authored dependent formula persists with an escaped quoted name');
select is(pg_temp.workbook()#>>'{sheets,0,cells,0,version}',pg_temp.workbook()->>'revision',
  'rewritten cells advance to the rename revision');
select is(pg_temp.change(135,jsonb_build_object(
  'type','edit-cells','sheetId',pg_temp.workbook()#>>'{sheets,0,id}',
  'expectedGridRevision',(pg_temp.workbook()#>>'{sheets,0,gridRevision}')::bigint - 1,
  'changes','[{"row":5,"column":1,"input":"=Plan!C2","expectedVersion":0}]'::jsonb
))->>'reason','structure','rename fences a formula draft referencing the sheet by its old name');
select is((select pg_temp.change(134,body)->>'revision' from workbook_sheet_rename),pg_temp.workbook()->>'revision',
  'a retry returns the original rename receipt without applying it twice');
select throws_ok($$select pg_temp.change(134,body||'{"name":"Different"}'::jsonb) from workbook_sheet_rename$$,
  '22023','Workbook request key reused','the rename receipt cannot be replayed with a different name');


create temporary table workbook_column_deletion as select jsonb_build_object(
  'type','delete-axis','sheetId',pg_temp.workbook()#>>'{sheets,1,id}','axis','column','at',2,'count',1,
  'expectedWorkbookRevision',(pg_temp.workbook()->>'revision')::bigint,
  'expectedStructureRevision',(pg_temp.workbook()->>'structureRevision')::bigint,
  'formulas',jsonb_build_array(jsonb_build_object(
    'sheetId',pg_temp.workbook()#>>'{sheets,0,id}','row',1,'column',1,'input',format('=%L!B2','Bob''s Q4')))
) as body;
select is(pg_temp.cells(140,'[{"row":5,"column":1,"input":"Peer edit while deleting","expectedVersion":0}]')->>'status',
  'saved','a peer can save while deletion is being prepared');
select is((select pg_temp.change(141,body)->>'reason' from workbook_column_deletion), 'structure',
  'a newer peer edit fences an old deletion snapshot');
update workbook_column_deletion set body = body || jsonb_build_object('expectedWorkbookRevision',(pg_temp.workbook()->>'revision')::bigint);
select is((select pg_temp.change(142,body)->>'status' from workbook_column_deletion), 'saved',
  'column deletion and formula rewrite commit together');
select is(pg_temp.workbook()#>>'{sheets,1,columnCount}','27','deleted column reduces the grid extent');
select is(pg_temp.workbook()#>>'{sheets,1,cells,0,column}','2','cells to the right move left');
select is(pg_temp.workbook()#>>'{sheets,0,cells,0,input}',format('=%L!B2','Bob''s Q4'),
  'the dependent formula references the moved cell');
select is((select pg_temp.change(142,body)->>'revision' from workbook_column_deletion),pg_temp.workbook()->>'revision',
  'retrying deletion replays its original receipt');

select is(pg_temp.change(143,jsonb_build_object(
  'type','delete-sheet','sheetId',pg_temp.workbook()#>>'{sheets,1,id}',
  'expectedWorkbookRevision',(pg_temp.workbook()->>'revision')::bigint,
  'expectedStructureRevision',(pg_temp.workbook()->>'structureRevision')::bigint,
  'formulas',jsonb_build_array(jsonb_build_object(
    'sheetId',pg_temp.workbook()#>>'{sheets,0,id}','row',1,'column',1,'input','=#REF!'))
))->>'status','saved','deleting a referenced sheet stores a permanent formula error');
select is(pg_temp.workbook()#>>'{sheets,0,cells,0,input}','=#REF!',
  'the deleted reference cannot relink if a tab later reuses its name');
create function pg_temp.cell_at(p_row integer, p_column integer) returns jsonb language sql stable as $$
  select cell from jsonb_array_elements(pg_temp.workbook()#>'{sheets,0,cells}') cell
  where (cell->>'row')::integer = p_row and (cell->>'column')::integer = p_column;
$$;

select is(pg_temp.cells(150,'[{"row":25,"column":10,"input":null,"format":{"kind":"percent","bold":true,"fill":"#FEF08A"},"expectedVersion":0}]')
  #>>'{cells,0,format,kind}', 'percent', 'formatting can track a blank cell');
select is(pg_temp.cells(150,'[{"row":25,"column":10,"input":null,"format":{"kind":"percent","bold":true,"fill":"#FEF08A"},"expectedVersion":0}]')
  #>>'{cells,0,format,fill}', '#FEF08A', 'replayed writes report the original formatting');
select is(pg_temp.cells(151,'[{"row":25,"column":10,"input":"0.125","expectedVersion":0}]')
  #>>'{cells,0,format,fill}', '#FEF08A', 'stale editors see the newer format in the conflict');
select is(pg_temp.cells(152,jsonb_build_array(jsonb_build_object('row',25,'column',10,'input','0.125',
  'expectedVersion',(pg_temp.cell_at(25,10)->>'version')::bigint)))->>'status',
  'saved', 'an input-only edit can use the current formatted cell version');
select is(pg_temp.cell_at(25,10)#>>'{format,kind}', 'percent', 'an input-only edit preserves existing formatting');
select throws_ok($$select pg_temp.cells(153,'[{"row":25,"column":11,"input":null,"format":{"fill":"transparent"},"expectedVersion":0}]')$$,
  '22023', 'Specify each cell address, input, and expected version', 'only supported color values can be stored');
select is(pg_temp.change(154,jsonb_build_object('type','insert-axis','sheetId',pg_temp.workbook()#>>'{sheets,0,id}',
  'axis','row','at',25,'count',1,'expectedStructureRevision',(pg_temp.workbook()->>'structureRevision')::bigint,
  'expectedWorkbookRevision',(pg_temp.workbook()->>'revision')::bigint,'formulas','[]'::jsonb))->>'status',
  'saved', 'inserting a row above saved formatting succeeds');
select is(pg_temp.cell_at(26,10)#>>'{format,fill}', '#FEF08A', 'formatting moves to the new row with its cell');
select is(pg_temp.change(155,jsonb_build_object('type','delete-axis','sheetId',pg_temp.workbook()#>>'{sheets,0,id}',
  'axis','row','at',25,'count',1,'expectedStructureRevision',(pg_temp.workbook()->>'structureRevision')::bigint,
  'expectedWorkbookRevision',(pg_temp.workbook()->>'revision')::bigint,'formulas','[]'::jsonb))->>'status',
  'saved', 'deleting the inserted row preserves the workbook layout');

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
