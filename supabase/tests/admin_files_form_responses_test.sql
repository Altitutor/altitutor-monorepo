begin;
select plan(8);

insert into public.forms (id, name, status)
values ('54701000-0000-4000-8000-000000000001', 'Workspace feedback', 'published'),
       ('54701000-0000-4000-8000-000000000002', 'Workspace draft', 'draft');

insert into public.form_versions (id, form_id, version_number, blocks, thank_you_message)
values
  ('54701000-0000-4000-8000-000000000011', '54701000-0000-4000-8000-000000000001', 1,
    '[{"id":"first","type":"short_text","title":"Old title"},{"id":"old","type":"short_text","title":"Old question"}]', 'Thanks'),
  ('54701000-0000-4000-8000-000000000012', '54701000-0000-4000-8000-000000000001', 2,
    '[{"id":"first","type":"short_text","title":"New title"},{"id":"section","type":"content","title":"Section"},{"id":"new","type":"number","title":"New question"}]', 'Thanks');
update public.forms set latest_published_version_id = '54701000-0000-4000-8000-000000000012'
where id = '54701000-0000-4000-8000-000000000001';

insert into public.form_responses (id, form_id, form_version_id, response_json)
values ('54701000-0000-4000-8000-000000000021', '54701000-0000-4000-8000-000000000001',
        '54701000-0000-4000-8000-000000000011', '{"answers":{"first":"Sample"}}');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select set_config('realtime.topic', 'workspace-form-responses:54701000-0000-4000-8000-000000000001', true);

select is((select name from public.vadmin_workspace_items
  where kind = 'form-responses' and id = '54701000-0000-4000-8000-000000000001'),
  'Workspace feedback responses', 'published form responses are discoverable in Files');
select is((select count(*) from public.vadmin_workspace_items
  where kind = 'form-responses' and id = '54701000-0000-4000-8000-000000000002'),
  0::bigint, 'an unpublished form is excluded from Files');
select results_eq(
  $$select id, label from public.workspace_form_response_columns('54701000-0000-4000-8000-000000000001')$$,
  $$values ('first'::text,'New title'::text), ('old','Old question'), ('new','New question')$$,
  'column IDs remain stable and retired questions remain available for old responses');
select is((select response_json#>>'{answers,first}' from public.form_responses
  where id = '54701000-0000-4000-8000-000000000021'), 'Sample', 'canonical response remains intact');
select ok(exists(select 1 from realtime.messages where topic = (select realtime.topic()) and event = 'changed'
  and payload::text not like '%Sample%'), 'authorized staff receive an invalidation without response data');

select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
select is((select count(*) from public.workspace_form_response_columns('54701000-0000-4000-8000-000000000001')),
  0::bigint, 'students cannot read form columns from the RPC');
select is((select count(*) from public.vadmin_workspace_items
  where kind = 'form-responses' and id = '54701000-0000-4000-8000-000000000001'),
  0::bigint, 'students cannot discover the response tables');
select is((select count(*) from realtime.messages where topic = (select realtime.topic())),
  0::bigint, 'students cannot receive workspace form responses broadcasts');

select * from finish();
rollback;
