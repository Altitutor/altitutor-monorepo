begin;
select plan(28);

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
set local role authenticated;

create function pg_temp.layout_read(p_view uuid default null, p_search text default null, p_config jsonb default null)
returns jsonb language sql as $$
  select public.workspace_database_read('75400000-0000-4000-8000-000000000001', p_view_id => p_view, p_search => p_search, p_config => p_config);
$$;

create function pg_temp.layout_change(p_operation jsonb) returns jsonb language sql as $$
  select public.workspace_database_change('75400000-0000-4000-8000-000000000001', gen_random_uuid(), case
    when p_operation->>'type' in ('add-field', 'add-formula-field', 'update-formula-field', 'trash-field', 'save-view')
      and not p_operation ? 'expectedSchemaRevision'
    then p_operation || jsonb_build_object('expectedSchemaRevision', pg_temp.layout_read()#>'{database,schemaRevision}')
    else p_operation end);
$$;

select is(public.workspace_database_create('75400000-0000-4000-8000-000000000001', 'Studio', null, '75400000-0000-4000-8000-000000000010')->>'status', 'saved', 'creates an isolated native database');
select is(pg_temp.layout_change('{"type":"add-field","id":"75400000-0000-4000-8000-000000000002","fieldType":"number","name":"Count","options":[]}')->>'status', 'saved', 'adds a source number column');
select is(pg_temp.layout_change('{"type":"add-field","id":"75400000-0000-4000-8000-000000000003","fieldType":"select","name":"Status","options":["Queued","Done"]}')->>'status', 'saved', 'adds a grouping column');
select is(pg_temp.layout_change('{"type":"add-field","id":"75400000-0000-4000-8000-000000000004","fieldType":"date","name":"Date","options":[]}')->>'status', 'saved', 'adds a timeline column');

select throws_ok($$select pg_temp.layout_change('{"type":"save-view","id":"75400000-0000-4000-8000-000000000005","name":"Board","config":{"sort":null,"filter":null,"layout":{"type":"board","fieldId":"75400000-0000-4000-8000-000000000004"}}}')$$,
  '22023', 'Choose a current column for this layout', 'rejects a date column as a board group');
select is(pg_temp.layout_change('{"type":"save-view","id":"75400000-0000-4000-8000-000000000005","name":"Board","config":{"sort":null,"filter":null,"layout":{"type":"board","fieldId":"75400000-0000-4000-8000-000000000003"}}}')->>'status',
  'saved', 'saves a board with a single-select group column');
select is(pg_temp.layout_change('{"type":"save-view","id":"75400000-0000-4000-8000-000000000006","name":"Timeline","config":{"sort":null,"filter":null,"layout":{"type":"timeline","fieldId":"75400000-0000-4000-8000-000000000004"}}}')->>'status',
  'saved', 'saves a timeline with a date column');
select is(pg_temp.layout_read()#>'{views,0,config,layout}', '{"type":"board","fieldId":"75400000-0000-4000-8000-000000000003"}'::jsonb, 'reads the saved board settings');
select is(pg_temp.layout_read()#>'{views,1,config,layout}', '{"type":"timeline","fieldId":"75400000-0000-4000-8000-000000000004"}'::jsonb, 'reads the saved timeline settings');

select throws_ok($$select pg_temp.layout_change('{"type":"add-formula-field","id":"75400000-0000-4000-8000-000000000007","name":"Double","formula":{"operator":"multiply","left":{"kind":"field","fieldId":"75400000-0000-4000-8000-000000000003"},"right":{"kind":"constant","value":2}}}')$$,
  '22023', 'Choose a current number column for the calculation', 'rejects a formula based on a nonnumeric field');
select is(pg_temp.layout_change('{"type":"add-formula-field","id":"75400000-0000-4000-8000-000000000007","name":"Double","formula":{"operator":"multiply","left":{"kind":"field","fieldId":"75400000-0000-4000-8000-000000000002"},"right":{"kind":"constant","value":2}}}')->>'status',
  'saved', 'saves a typed formula');
select is(pg_temp.layout_read()#>>'{fields,4,formula,operator}', 'multiply', 'shows the formula definition');
select is(pg_temp.layout_change('{"type":"add-record","id":"75400000-0000-4000-8000-000000000008"}')->>'status', 'saved', 'adds the first record');
select is(pg_temp.layout_change('{"type":"add-record","id":"75400000-0000-4000-8000-000000000009"}')->>'status', 'saved', 'adds the second record');
select is(pg_temp.layout_read()#>'{records,0,cells,75400000-0000-4000-8000-000000000007,value}', 'null'::jsonb, 'a missing operand yields an empty value');
select is(pg_temp.layout_change('{"type":"set-cell","recordId":"75400000-0000-4000-8000-000000000008","fieldId":"75400000-0000-4000-8000-000000000002","value":8,"expectedRevision":0}')->>'status',
  'saved', 'sets the first formula input');
select is(pg_temp.layout_change('{"type":"set-cell","recordId":"75400000-0000-4000-8000-000000000009","fieldId":"75400000-0000-4000-8000-000000000002","value":12,"expectedRevision":0}')->>'status',
  'saved', 'sets the second formula input');
select is(pg_temp.layout_read()#>'{records,0,cells,75400000-0000-4000-8000-000000000007,value}', '16'::jsonb, 'calculates the value from the current inputs');
select is(pg_temp.layout_read(p_search => '24')#>>'{records,0,id}', '75400000-0000-4000-8000-000000000009', 'search finds a calculated value');
select is(pg_temp.layout_read(p_config => '{"sort":{"fieldId":"75400000-0000-4000-8000-000000000007","direction":"desc"},"filter":null}')#>>'{records,0,id}', '75400000-0000-4000-8000-000000000009',
  'sort uses the calculated values');
select is(pg_temp.layout_read(p_config => '{"sort":null,"filter":{"fieldId":"75400000-0000-4000-8000-000000000007","operator":"equals","value":24}}')#>>'{records,0,id}', '75400000-0000-4000-8000-000000000009',
  'filter uses the calculated value');
select throws_ok($$select pg_temp.layout_change('{"type":"set-cell","recordId":"75400000-0000-4000-8000-000000000008","fieldId":"75400000-0000-4000-8000-000000000007","value":1,"expectedRevision":0}')$$,
  '22023', 'Calculation cells are read-only', 'calculated cells reject authored values');
select is(pg_temp.layout_change('{"type":"update-formula-field","id":"75400000-0000-4000-8000-000000000007","formula":{"operator":"divide","left":{"kind":"field","fieldId":"75400000-0000-4000-8000-000000000002"},"right":{"kind":"constant","value":0}}}')->>'status',
  'saved', 'updates the formula definition');
select is(pg_temp.layout_read()#>'{records,0,cells,75400000-0000-4000-8000-000000000007,value}', 'null'::jsonb, 'division by zero yields an empty value');
select is(pg_temp.layout_change('{"type":"trash-field","id":"75400000-0000-4000-8000-000000000003"}')->>'status', 'saved', 'retires the board group column');
select is(pg_temp.layout_read()#>'{views,0,config,layout}', '{"type":"table"}'::jsonb, 'retiring the group column safely returns the board to a table');
select is(pg_temp.layout_read()#>>'{views,1,config,layout,type}', 'timeline', 'an unrelated view keeps its layout');
select ok(not has_function_privilege('workspace_database_data.calculate_value(uuid,uuid,jsonb)', 'execute'), 'staff cannot execute the private evaluator directly');

select * from finish();
rollback;
