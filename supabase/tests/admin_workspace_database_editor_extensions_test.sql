begin;
select plan(20);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
set local role authenticated;

create function pg_temp.editor_read(p_record uuid default null) returns jsonb language sql as $$
  select public.workspace_database_read('55500000-0000-4000-8000-000000000001',p_record_id => p_record)
$$;
create function pg_temp.editor_change(p_operation jsonb) returns jsonb language sql as $$
  select public.workspace_database_change('55500000-0000-4000-8000-000000000001',gen_random_uuid(),p_operation)
$$;

select is(public.workspace_database_create('55500000-0000-4000-8000-000000000001','Database editor',null,gen_random_uuid())->>'status',
  'saved','creates a native database');
select is(pg_temp.editor_read()#>>'{database,createdBy,id}', '00000000-0000-0000-0000-000000000001', 'the creator is available');
select is(pg_temp.editor_change(jsonb_build_object('type','insert-field','id','55500000-0000-4000-8000-000000000002','name','Students',
  'column',jsonb_build_object('fieldType','entities','entityType','student','options',jsonb_build_array()),
  'anchor',jsonb_build_object('fieldId',pg_temp.editor_read()#>>'{fields,0,id}','side','before'),'expectedSchemaRevision',1))->>'status',
  'saved','inserts a singular/plural typed reference column by an active neighbor');
select is(pg_temp.editor_read()#>>'{fields,0,entityType}', 'student','preserves the entity type in the editor snapshot');
select is(pg_temp.editor_change('{"type":"move-field","id":"55500000-0000-4000-8000-000000000002","direction":"right","expectedSchemaRevision":2}')->>'status',
  'saved','moves the new column right');
select is(pg_temp.editor_read()#>>'{fields,1,name}', 'Students','reads the updated column order');
select is(pg_temp.editor_change('{"type":"add-record","id":"55500000-0000-4000-8000-000000000003"}')->>'status','saved','adds a source row');
select throws_ok($$select pg_temp.editor_change('{"type":"set-cell","recordId":"55500000-0000-4000-8000-000000000003","fieldId":"55500000-0000-4000-8000-000000000002","value":[{"id":"55500000-0000-4000-8000-000000000099","label":"Missing"}],"expectedRevision":0}')$$,
  '22023','Referenced entity not found','rejects an ID missing from the chosen entity type');
select is(pg_temp.editor_change('{"type":"set-cell","recordId":"55500000-0000-4000-8000-000000000003","fieldId":"55500000-0000-4000-8000-000000000002","value":[{"id":"10000000-0000-0000-0000-000000000001","label":"Alice Williams"},{"id":"10000000-0000-0000-0000-000000000002","label":"Bob Taylor"}],"expectedRevision":0}')->>'status',
  'saved','stores several typed references');
select is(pg_temp.editor_read()#>>'{fields,1,hasValues}', 'true','the field reports populated values on the entire database');
select is(pg_temp.editor_change('{"type":"duplicate-record","id":"55500000-0000-4000-8000-000000000004","recordId":"55500000-0000-4000-8000-000000000003","expectedRecordRevision":1}')->>'target',
  'record','rejects duplication from a stale record revision');
select is(pg_temp.editor_change('{"type":"duplicate-record","id":"55500000-0000-4000-8000-000000000004","recordId":"55500000-0000-4000-8000-000000000003","expectedRecordRevision":2}')->>'status',
  'saved','duplicates the current record');
select is(pg_temp.editor_read('55500000-0000-4000-8000-000000000004')#>>'{records,0,cells,55500000-0000-4000-8000-000000000002,value,1,label}',
  'Bob Taylor','copies references in order to an independent record');
select is(pg_temp.editor_change('{"type":"change-field","id":"55500000-0000-4000-8000-000000000002","column":{"fieldType":"text","entityType":null,"options":[]},"expectedSchemaRevision":3}')->>'status',
  'saved','safely converts populated references into their display text');
select is(pg_temp.editor_read('55500000-0000-4000-8000-000000000003')#>>'{records,0,cells,55500000-0000-4000-8000-000000000002,value}',
  'Alice Williams, Bob Taylor','the conversion preserves human-readable values');
select is(pg_temp.editor_read('55500000-0000-4000-8000-000000000003')#>>'{records,0,cells,55500000-0000-4000-8000-000000000002,revision}',
  '2','conversion increments the cell revision');
select throws_ok($$select pg_temp.editor_change('{"type":"change-field","id":"55500000-0000-4000-8000-000000000002","column":{"fieldType":"entity","entityType":"student","options":[]},"expectedSchemaRevision":4}')$$,
  '22023','This column contains values. Change to text or use a new column to keep them','populated text is not reinterpreted as a reference');
select is(pg_temp.editor_change(jsonb_build_object('type','change-field','id',pg_temp.editor_read()#>>'{fields,0,id}',
  'column',jsonb_build_object('fieldType','entity','entityType','student','options',jsonb_build_array()),'expectedSchemaRevision',4))->>'status',
  'saved','an empty text column converts to a typed reference');
select ok(not has_function_privilege('workspace_database_data.change_database_before_editor_extensions(uuid,uuid,jsonb)', 'execute'),
  'staff cannot bypass the checked mutation wrapper');
select ok(not has_function_privilege('workspace_database_data.read_database_before_editor_extensions(uuid,integer,uuid,boolean,text,jsonb,uuid)', 'execute'),
  'staff cannot call previous read delegate directly');
select * from finish();
rollback;
