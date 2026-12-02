begin;
select plan(49);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
set local role authenticated;

create function pg_temp.database_change(p_operation jsonb, p_request uuid default gen_random_uuid()) returns jsonb
language sql as $$
  select public.workspace_database_change('54700000-0000-4000-8000-000000000001', p_request, p_operation);
$$;

select is(public.workspace_database_create(
    '54700000-0000-4000-8000-000000000001', 'Intake', null, '54700000-0000-4000-8000-000000000021'
  )->>'status', 'saved', 'staff creates a database');
select is(public.workspace_database_create(
    '54700000-0000-4000-8000-000000000001', 'Intake', null, '54700000-0000-4000-8000-000000000021'
  )->>'revision', '1', 'creation can be replayed with an identical request key');
select is(public.workspace_database_read('54700000-0000-4000-8000-000000000001')#>>'{fields,0,name}',
  'Name', 'new databases have a default Name column without duplicating it on replay');
select throws_ok($$select public.workspace_database_create(
    '54700000-0000-4000-8000-000000000001', 'Different request', null, '54700000-0000-4000-8000-000000000021'
  )$$, '22023', 'Request key was reused for another change', 'reusing a request key for a different body is rejected');

select is(pg_temp.database_change('{"type":"add-field","id":"54700000-0000-4000-8000-000000000002","name":"Status","fieldType":"text","options":[],"expectedSchemaRevision":1}')->>'status',
  'saved', 'staff adds a typed field');
select is(pg_temp.database_change('{"type":"add-field","id":"54700000-0000-4000-8000-000000000003","name":"Count","fieldType":"number","options":[],"expectedSchemaRevision":2}')->>'status',
  'saved', 'staff adds another typed field');
select is(pg_temp.database_change('{"type":"rename-field","id":"54700000-0000-4000-8000-000000000002","name":"Wrong","expectedSchemaRevision":2}')->>'target',
  'schema', 'structural changes detect a stale schema');
select is(pg_temp.database_change('{"type":"add-record","id":"54700000-0000-4000-8000-000000000004"}')->>'status',
  'saved', 'staff adds a record');
select is(pg_temp.database_change(
    '{"type":"set-cell","recordId":"54700000-0000-4000-8000-000000000004","fieldId":"54700000-0000-4000-8000-000000000002","value":"Ready","expectedRevision":0}',
    '54700000-0000-4000-8000-000000000022'
  )#>>'{cell,value}', 'Ready', 'the first conditional write persists');
select is(pg_temp.database_change('{"type":"set-cell","recordId":"54700000-0000-4000-8000-000000000004","fieldId":"54700000-0000-4000-8000-000000000003","value":9,"expectedRevision":0}')->>'status',
  'saved', 'a disjoint field still accepts the original empty revision');
select is(pg_temp.database_change('{"type":"set-cell","recordId":"54700000-0000-4000-8000-000000000004","fieldId":"54700000-0000-4000-8000-000000000002","value":"Overwritten","expectedRevision":0}')#>>'{cell,value}',
  'Ready', 'a stale edit returns the newer value');
select is(pg_temp.database_change(
    '{"type":"set-cell","recordId":"54700000-0000-4000-8000-000000000004","fieldId":"54700000-0000-4000-8000-000000000002","value":"Ready","expectedRevision":0}',
    '54700000-0000-4000-8000-000000000022'
  )->>'revision', '5', 'ambiguous retries read back the original committed result');
select throws_ok($$select pg_temp.database_change('{"type":"set-cell","recordId":"54700000-0000-4000-8000-000000000004","fieldId":"54700000-0000-4000-8000-000000000003","value":"Invalid","expectedRevision":1}')$$,
  '22023', 'Enter a valid number value', 'database writes enforce field type');
select is(public.workspace_database_read('54700000-0000-4000-8000-000000000001',0,null,false)
  #>>'{records,0,cells,54700000-0000-4000-8000-000000000003,value}', '9', 'the staff read boundary shows the two persisted edits');
select is(pg_temp.database_change('{"type":"set-cell","recordId":"54700000-0000-4000-8000-000000000004","fieldId":"54700000-0000-4000-8000-000000000002","value":null,"expectedRevision":1}')#>>'{cell,revision}',
  '2', 'clearing a value preserves the revision');
select is(pg_temp.database_change('{"type":"set-cell","recordId":"54700000-0000-4000-8000-000000000004","fieldId":"54700000-0000-4000-8000-000000000002","value":"Resurrected","expectedRevision":0}')->>'status',
  'conflict', 'a cleared cell cannot be restored from a stale empty revision');

select is(pg_temp.database_change('{"type":"save-view","id":"54700000-0000-4000-8000-000000000006","name":"Priorities","config":{"sort":{"fieldId":"54700000-0000-4000-8000-000000000003","direction":"desc"},"filter":null},"expectedSchemaRevision":3}')->>'status',
  'saved', 'staff can save table sorting');
select is(pg_temp.database_change('{"type":"add-record","id":"54700000-0000-4000-8000-000000000005"}')->>'status',
  'saved', 'staff creates a second record');
select is(pg_temp.database_change('{"type":"set-cell","recordId":"54700000-0000-4000-8000-000000000005","fieldId":"54700000-0000-4000-8000-000000000003","value":3,"expectedRevision":0}')->>'status',
  'saved', 'staff sets the second record number');
select is(public.workspace_database_read('54700000-0000-4000-8000-000000000001',0,'54700000-0000-4000-8000-000000000006',false)#>>'{records,0,id}',
  '54700000-0000-4000-8000-000000000004', 'a saved view sorts persisted numbers');
select is(pg_temp.database_change('{"type":"update-view","id":"54700000-0000-4000-8000-000000000006","config":{"sort":{"fieldId":"54700000-0000-4000-8000-000000000003","direction":"desc"},"filter":{"fieldId":"54700000-0000-4000-8000-000000000003","operator":"equals","value":3}},"expectedSchemaRevision":4}')->>'status',
  'saved', 'staff can add a typed filter to a saved view');
select is(public.workspace_database_read('54700000-0000-4000-8000-000000000001',0,'54700000-0000-4000-8000-000000000006',false)#>>'{records,0,id}',
  '54700000-0000-4000-8000-000000000005', 'a saved view filters before the record page is returned');
select is(public.workspace_database_read('54700000-0000-4000-8000-000000000001', p_search => ' 9 ')#>>'{records,0,id}',
  '54700000-0000-4000-8000-000000000004', 'editor search queries active typed cells');
select is(jsonb_array_length(public.workspace_database_read('54700000-0000-4000-8000-000000000001',
    p_search => '9', p_view_id => '54700000-0000-4000-8000-000000000006')->'records'),
  0, 'editor search applies before paging and combines with the selected saved view');
select is(public.workspace_database_read('54700000-0000-4000-8000-000000000001',
    p_view_id => '54700000-0000-4000-8000-000000000006',
    p_config => '{"sort":null,"filter":{"fieldId":"54700000-0000-4000-8000-000000000003","operator":"equals","value":9}}')#>>'{records,0,id}',
  '54700000-0000-4000-8000-000000000004', 'temporary filters replace saved view configuration for the read');
select is(public.workspace_database_read('54700000-0000-4000-8000-000000000001',
    p_view_id => '54700000-0000-4000-8000-000000000006', p_search => 'nothing',
    p_record_id => '54700000-0000-4000-8000-000000000004')#>>'{records,0,id}',
  '54700000-0000-4000-8000-000000000004', 'a record dialog can keep an independently fetched record outside the grid filter');
select is(pg_temp.database_change('{"type":"trash-field","id":"54700000-0000-4000-8000-000000000003","expectedSchemaRevision":5}')->>'status',
  'saved', 'staff can retire a field referenced by a saved view');
select is(public.workspace_database_read('54700000-0000-4000-8000-000000000001',0,'54700000-0000-4000-8000-000000000006',false)#>'{views,0,config}',
  '{"sort":null,"filter":null}'::jsonb, 'retiring a field clears only its saved sort and filter');
select is(pg_temp.database_change('{"type":"trash-record","id":"54700000-0000-4000-8000-000000000004","expectedRecordRevision":3}')->>'target',
  'record', 'a record cannot be retired from a stale version');
select is(pg_temp.database_change('{"type":"trash-record","id":"54700000-0000-4000-8000-000000000004","expectedRecordRevision":4}')->>'status',
  'saved', 'staff can retire a current record');
select is(public.workspace_database_read('54700000-0000-4000-8000-000000000001',0,null,true)#>>'{records,0,id}',
  '54700000-0000-4000-8000-000000000004', 'retired records are available through their archive');
select is(pg_temp.database_change('{"type":"restore-record","id":"54700000-0000-4000-8000-000000000004","expectedRecordRevision":5}')->>'status',
  'saved', 'staff can restore a retired record with the same ID');

select is(pg_temp.database_change('{"type":"update-view","id":"54700000-0000-4000-8000-000000000006","config":{"sort":null,"filter":{"fieldId":"54700000-0000-4000-8000-000000000002","operator":"equals","value":"Open"}},"expectedSchemaRevision":6}')->>'status',
  'saved', 'a different session can change saved view configuration');
select is(pg_temp.database_change('{"type":"rename-view","id":"54700000-0000-4000-8000-000000000006","name":"Latest label","expectedSchemaRevision":6}')->>'target',
  'schema', 'rename observes a stale schema revision before attempting a write');
select is(pg_temp.database_change('{"type":"rename-view","id":"54700000-0000-4000-8000-000000000006","name":"Latest label","expectedSchemaRevision":7}')->>'status',
  'saved', 'a confirmed rename updates the current saved view');
select is(public.workspace_database_read('54700000-0000-4000-8000-000000000001')#>>'{views,0,config,filter,value}', 'Open',
  'a confirmed rename preserves the newer saved view configuration');
select is(pg_temp.database_change('{"type":"update-view","id":"54700000-0000-4000-8000-000000000006","config":{"sort":null,"filter":null},"expectedSchemaRevision":7}')->>'target',
  'schema', 'a config edit checks the schema revision from the start of the draft');
select throws_ok($$select pg_temp.database_change('{"type":"save-view","id":"54700000-0000-4000-8000-000000000006","name":"Priorities","config":{"sort":null,"filter":null},"expectedSchemaRevision":8}')$$,
  '23505', null, 'view creation does not overwrite a previously created view');
select is(pg_temp.database_change('{"type":"delete-view","id":"54700000-0000-4000-8000-000000000006","expectedSchemaRevision":8}')->>'status',
  'saved', 'the saved view can be deleted');
select throws_ok($$select pg_temp.database_change('{"type":"rename-view","id":"54700000-0000-4000-8000-000000000006","name":"Latest label","expectedSchemaRevision":9}')$$,
  'P0002', 'Table view is unavailable', 'renaming a deleted view cannot recreate it');
select throws_ok($$select pg_temp.database_change('{"type":"update-view","id":"54700000-0000-4000-8000-000000000006","config":{"sort":null,"filter":null},"expectedSchemaRevision":9}')$$,
  'P0002', 'Table view is unavailable', 'editing deleted view configuration cannot recreate it');
select ok(not has_function_privilege('workspace_database_data.change_database_before_view_guards(uuid,uuid,jsonb)', 'execute'),
  'staff may not call the previous mutation implementation directly');

-- Local fixture grants are intentionally broad. Check actual write authority
-- so the assertion covers both a denied grant and an RLS-blocked update.
create function pg_temp.database_bypass() returns integer language plpgsql as $$
declare n integer;
begin
  update public.workspace_databases set name = 'Bypassed'
    where id = '54700000-0000-4000-8000-000000000001';
  get diagnostics n = row_count;
  return n;
exception when insufficient_privilege then
  return 0;
end;
$$;
select is(pg_temp.database_bypass(), 0, 'staff cannot bypass the mutation guard through direct table writes');

select set_config('realtime.topic', 'workspace-database:54700000-0000-4000-8000-000000000001', true);
select ok(exists(select 1 from realtime.messages where topic=(select realtime.topic()) and event='changed'),
  'staff can subscribe to database changes');
select throws_ok($$insert into realtime.messages(topic,event,payload,extension,private)
  values ('workspace-database:54700000-0000-4000-8000-000000000001','changed','{}','broadcast',true)$$, '42501',
  'new row violates row-level security policy for table "messages"', 'clients cannot forge change broadcasts');
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);

select is((select count(*) from public.workspace_databases where id='54700000-0000-4000-8000-000000000001'),
  0::bigint, 'students cannot read workspace database metadata');
select throws_ok($$select public.workspace_database_read('54700000-0000-4000-8000-000000000001',0,null,false)$$,
  '42501', 'Active administrator required', 'students cannot read the native database snapshot');
select throws_ok($$select public.workspace_database_read('54700000-0000-4000-8000-000000000001',
    p_search => '9', p_record_id => '54700000-0000-4000-8000-000000000004')$$,
  '42501', 'Active administrator required', 'direct reads and search retain the staff authorization check');
select is((select count(*) from realtime.messages where topic=(select realtime.topic()) and event='changed'),
  0::bigint, 'students cannot subscribe to database changes');

select * from finish();
rollback;
