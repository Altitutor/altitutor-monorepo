begin;
select plan(52);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
set local role authenticated;

create function pg_temp.layout_read(p_view uuid default null, p_search text default null, p_config jsonb default null, p_offset integer default 0)
returns jsonb language sql as $$
  select public.workspace_database_read('75400000-0000-4000-8000-000000000001', p_offset => p_offset, p_view_id => p_view, p_search => p_search, p_config => p_config);
$$;

create function pg_temp.layout_change(p_operation jsonb) returns jsonb language sql as $$
  select public.workspace_database_change('75400000-0000-4000-8000-000000000001', gen_random_uuid(), case
    when p_operation->>'type' in ('add-field', 'add-formula-field', 'update-formula-field', 'trash-field', 'save-view', 'update-view')
      and not p_operation ? 'expectedSchemaRevision'
    then p_operation || jsonb_build_object('expectedSchemaRevision', pg_temp.layout_read()#>'{database,schemaRevision}')
    else p_operation end);
$$;

select is(public.workspace_database_create('75400000-0000-4000-8000-000000000001', 'Studio', null, '75400000-0000-4000-8000-000000000010')->>'status', 'saved', 'creates an isolated native database');
select is(pg_temp.layout_change('{"type":"add-field","id":"75400000-0000-4000-8000-00000000a002","fieldType":"number","name":"Count","options":[]}')->>'status', 'saved', 'adds a source number column');
select is(pg_temp.layout_change('{"type":"add-field","id":"75400000-0000-4000-8000-00000000b003","fieldType":"select","name":"Status","options":["Queued","Done"]}')->>'status', 'saved', 'adds a grouping column');
select is(pg_temp.layout_change('{"type":"add-field","id":"75400000-0000-4000-8000-000000000004","fieldType":"date","name":"Date","options":[]}')->>'status', 'saved', 'adds a timeline column');

select throws_ok($$select pg_temp.layout_change('{"type":"save-view","id":"75400000-0000-4000-8000-000000000005","name":"Board","config":{"sort":null,"filter":null,"layout":{"type":"board","fieldId":"75400000-0000-4000-8000-000000000004"}}}')$$,
  '22023', 'Choose a current column for this layout', 'rejects a date column as a board group');
select is(pg_temp.layout_change('{"type":"save-view","id":"75400000-0000-4000-8000-000000000005","name":"Board","config":{"sort":null,"filter":null,"layout":{"type":"board","fieldId":"75400000-0000-4000-8000-00000000B003"}}}')->>'status',
  'saved', 'saves a board with a single-select group column');
select is(pg_temp.layout_change('{"type":"save-view","id":"75400000-0000-4000-8000-000000000006","name":"Timeline","config":{"sort":null,"filter":null,"layout":{"type":"timeline","fieldId":"75400000-0000-4000-8000-000000000004"}}}')->>'status',
  'saved', 'saves a timeline with a date column');
select is(pg_temp.layout_read()#>'{views,0,config,layout}', '{"type":"board","fieldId":"75400000-0000-4000-8000-00000000B003"}'::jsonb, 'reads the saved board settings');
select is(pg_temp.layout_read()#>'{views,1,config,layout}', '{"type":"timeline","fieldId":"75400000-0000-4000-8000-000000000004"}'::jsonb, 'reads the saved timeline settings');

select throws_ok($$select pg_temp.layout_change('{"type":"add-formula-field","id":"75400000-0000-4000-8000-000000000007","name":"Double","formula":{"operator":"multiply","left":{"kind":"field","fieldId":"75400000-0000-4000-8000-00000000b003"},"right":{"kind":"constant","value":2}}}')$$,
  '22023', 'Choose a current number column for the calculation', 'rejects a formula based on a nonnumeric field');
select is(pg_temp.layout_change('{"type":"add-formula-field","id":"75400000-0000-4000-8000-000000000007","name":"Double","formula":{"operator":"multiply","left":{"kind":"field","fieldId":"75400000-0000-4000-8000-00000000a002"},"right":{"kind":"constant","value":2}}}')->>'status',
  'saved', 'saves a typed formula');
select is(pg_temp.layout_read()#>>'{fields,4,formula,operator}', 'multiply', 'shows the formula definition');
select is(pg_temp.layout_change('{"type":"add-record","id":"75400000-0000-4000-8000-000000000008"}')->>'status', 'saved', 'adds the first record');
select is(pg_temp.layout_change('{"type":"add-record","id":"75400000-0000-4000-8000-000000000009"}')->>'status', 'saved', 'adds the second record');
select is(pg_temp.layout_read()#>'{records,0,cells,75400000-0000-4000-8000-000000000007,value}', 'null'::jsonb, 'a missing operand yields an empty value');
select is(pg_temp.layout_change('{"type":"set-cell","recordId":"75400000-0000-4000-8000-000000000008","fieldId":"75400000-0000-4000-8000-00000000a002","value":8,"expectedRevision":0}')->>'status',
  'saved', 'sets the first formula input');
select is(pg_temp.layout_change('{"type":"set-cell","recordId":"75400000-0000-4000-8000-000000000009","fieldId":"75400000-0000-4000-8000-00000000a002","value":12,"expectedRevision":0}')->>'status',
  'saved', 'sets the second formula input');
select is(pg_temp.layout_read()#>'{records,0,cells,75400000-0000-4000-8000-000000000007,value}', '16'::jsonb, 'calculates the value from the current inputs');
select is(pg_temp.layout_read(p_search => '24')#>>'{records,0,id}', '75400000-0000-4000-8000-000000000009', 'search finds a calculated value');
select is(pg_temp.layout_read(p_config => '{"sort":{"fieldId":"75400000-0000-4000-8000-000000000007","direction":"desc"},"filter":null}')#>>'{records,0,id}', '75400000-0000-4000-8000-000000000009',
  'sort uses the calculated values');
select is(pg_temp.layout_read(p_config => '{"sort":null,"filter":{"fieldId":"75400000-0000-4000-8000-000000000007","operator":"equals","value":24}}')#>>'{records,0,id}', '75400000-0000-4000-8000-000000000009',
  'filter uses the calculated value');
select throws_ok($$select pg_temp.layout_change('{"type":"set-cell","recordId":"75400000-0000-4000-8000-000000000008","fieldId":"75400000-0000-4000-8000-000000000007","value":1,"expectedRevision":0}')$$,
  '22023', 'Calculation cells are read-only', 'calculated cells reject authored values');
select is(pg_temp.layout_change('{"type":"update-formula-field","id":"75400000-0000-4000-8000-000000000007","formula":{"operator":"divide","left":{"kind":"field","fieldId":"75400000-0000-4000-8000-00000000A002"},"right":{"kind":"constant","value":0}}}')->>'status',
  'saved', 'updates the formula definition');
select is(pg_temp.layout_read()#>'{records,0,cells,75400000-0000-4000-8000-000000000007,value}', 'null'::jsonb, 'division by zero yields an empty value');
select is(pg_temp.layout_change('{"type":"trash-field","id":"75400000-0000-4000-8000-00000000b003"}')->>'status', 'saved', 'retires the board group column');
select is(pg_temp.layout_read()#>'{views,0,config,layout}', '{"type":"table"}'::jsonb, 'retiring an uppercase group reference safely returns the board to a table');
select is(pg_temp.layout_read()#>>'{views,1,config,layout,type}', 'timeline', 'an unrelated view keeps its layout');
select ok(not has_function_privilege('workspace_database_data.calculate_value(uuid,uuid,jsonb)', 'execute'), 'staff cannot execute the private evaluator directly');

select throws_ok($$select pg_temp.layout_change('{"type":"trash-field","id":"75400000-0000-4000-8000-00000000a002"}')$$,
  '22023', 'Change or remove the formulas that use this column first', 'an uppercase formula operand protects its referenced column from removal');
select is(pg_temp.layout_change('{"type":"update-view","id":"75400000-0000-4000-8000-000000000006","config":{"sort":{"fieldId":"75400000-0000-4000-8000-000000000004","direction":"asc"},"filter":null}}')->>'status',
  'saved', 'legacy clients can update sort and filter for a timeline');
select is(pg_temp.layout_read()#>>'{views,1,config,layout,type}', 'timeline', 'legacy updates preserve the saved layout');
select throws_ok($$select pg_temp.layout_read('75400000-0000-4000-8000-000000000006', p_config => '{"month":"2027-13"}')$$,
  '22023', 'Choose a valid timeline month', 'rejects out-of-range timeline month at the SQL boundary');

-- Put more than one generic page before the first record scheduled in May.
reset role;
insert into workspace_database_data.records (database_id, id, created_at)
  select '75400000-0000-4000-8000-000000000001',
    ('75400000-0000-4000-8001-' || lpad(i::text, 12, '0'))::uuid,
    timestamptz '2000-01-01 00:00:00+00'
  from generate_series(1, 203) i;
insert into workspace_database_data.cells (database_id, record_id, field_id, value, revision)
  select database_id, id, '75400000-0000-4000-8000-000000000004',
    case when right(id::text, 12)::integer <= 101 then '"2027-04-30"'::jsonb else '"2027-05-01"'::jsonb end, 1
  from workspace_database_data.records where database_id = '75400000-0000-4000-8000-000000000001'
    and id::text like '75400000-0000-4000-8001-%';
set local role authenticated;

select is(pg_temp.layout_read()#>>'{records,0,cells,75400000-0000-4000-8000-000000000004,value}', '2027-04-30',
  'records from another month fill the unscoped first page');
select is(pg_temp.layout_read('75400000-0000-4000-8000-000000000006', p_config => '{"month":"2027-05"}')#>>'{records,0,id}',
  '75400000-0000-4000-8001-000000000102', 'timeline applies its month before pagination and includes the first day');
select is(pg_temp.layout_read('75400000-0000-4000-8000-000000000006', p_config => '{"month":"2027-05"}')#>>'{hasMore}',
  'true', 'the timeline reports another page for the selected month');
select is(pg_temp.layout_read('75400000-0000-4000-8000-000000000006', p_config => '{"month":"2027-05"}', p_offset => 100)#>>'{records,0,id}',
  '75400000-0000-4000-8001-000000000202', 'next page stays in the selected month');
select is(pg_temp.layout_read('75400000-0000-4000-8000-000000000006', p_config => '{"month":"2027-04"}')#>>'{hasMore}',
  'true', 'other months can be queried independently');
select is(pg_temp.layout_read('75400000-0000-4000-8000-000000000006', p_config => '{"month":"2027-06"}')#>>'{records,0,cells,75400000-0000-4000-8000-000000000004,value}',
  null, 'unscheduled records remain available for months with no scheduled items');
select is(pg_temp.layout_read('75400000-0000-4000-8000-000000000006', p_config => '{"month":"2027-05"}', p_search => '2027-04-30')->'records',
  '[]'::jsonb, 'timeline month combines with workspace search');
select is(pg_temp.layout_change('{"type":"update-view","id":"75400000-0000-4000-8000-000000000006","config":{"layout":{"type":"table"},"sort":null,"filter":null}}')->>'status',
  'saved', 'an explicit Table conversion updates the saved layout');
select is(pg_temp.layout_read()#>>'{views,1,config,layout,type}', 'table', 'explicit Table overrides the saved Timeline');

select is(pg_temp.layout_change('{
  "type":"update-view","id":"75400000-0000-4000-8000-000000000006","name":"Selected May records",
  "config":{"layout":{"type":"table"},"sort":{"fieldId":"75400000-0000-4000-8000-000000000004","direction":"desc"},
    "groupBy":"75400000-0000-4000-8000-000000000004","filter":null,
    "visibleColumns":["75400000-0000-4000-8000-000000000004"],"conditions":[
      {"fieldKey":"75400000-0000-4000-8000-000000000004","operator":"contains","values":["2027-05"]},
      {"fieldKey":"75400000-0000-4000-8000-00000000a002","operator":"none","values":["12"]}
    ]
  }
}')->>'status', 'saved', 'updates the name and standard display settings in one revision');
select is(pg_temp.layout_read()#>>'{views,1,name}', 'Selected May records', 'the updated view name is persisted');
select is(pg_temp.layout_read()#>>'{views,1,config,groupBy}', '75400000-0000-4000-8000-000000000004', 'grouping is persisted');
select is(pg_temp.layout_read()#>'{views,1,config,visibleColumns}', '["75400000-0000-4000-8000-000000000004"]'::jsonb,
  'card properties are persisted');
select is(pg_temp.layout_read('75400000-0000-4000-8000-000000000006')#>>'{records,0,id}',
  '75400000-0000-4000-8001-000000000102', 'saved conditions are applied before pagination');
select is(pg_temp.layout_read(p_config => '{
  "sort":null,"filter":null,"conditions":[
    {"fieldKey":"75400000-0000-4000-8000-000000000004","operator":"contains","values":["2027-05"]},
    {"fieldKey":"75400000-0000-4000-8000-00000000a002","operator":"equals","values":["12"]}
  ]
}')->'records', '[]'::jsonb, 'different column conditions are ANDed');
select throws_ok($$select pg_temp.layout_read(p_config => '{"sort":null,"filter":null,"conditions":[{"fieldKey":"invalid","operator":"any","values":["x"]}]}')$$,
  '22023', 'Choose a valid field, operator and filter values', 'rejects malformed conditions at direct RPC boundary');

select is(pg_temp.layout_change('{"type":"trash-field","id":"75400000-0000-4000-8000-000000000004"}')->>'status',
  'saved', 'retires a field referenced by the saved display settings');
select is(pg_temp.layout_read()#>'{views,1,config,visibleColumns}', '[]'::jsonb,
  'deleting a field clears its saved visibility');
select is(pg_temp.layout_read()#>'{views,1,config,groupBy}', 'null'::jsonb, 'deleting a field clears its saved grouping');
select is(pg_temp.layout_change('{"type":"update-view","id":"75400000-0000-4000-8000-000000000006","config":{"sort":null,"filter":null}}')->>'status',
  'saved', 'legacy changes still work after deleted display and filter refs are removed');

select * from finish();
rollback;
