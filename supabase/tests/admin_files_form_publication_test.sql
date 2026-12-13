begin;
select plan(23);

insert into public.forms (id, name, draft_blocks)
values ('61110000-0000-4000-8000-000000000001', 'Original form', '[]');
update public.forms
set draft_name = 'Fictional workshop', draft_purpose = 'other', draft_access_type = 'public_link',
  draft_submission_limit = 'unlimited', draft_revision = '61110000-0000-4000-8000-000000000002'
where id = '61110000-0000-4000-8000-000000000001';

select is((select name from public.forms where id = '61110000-0000-4000-8000-000000000001'),
  'Original form', 'saving a draft does not change live metadata');
select function_privs_are('public', 'publish_workspace_form', array['uuid','uuid','text','uuid','jsonb'],
  'authenticated', array[]::text[], 'the publication transaction is internal to the authorized route');
select throws_ok($$
  select public.publish_workspace_form('61110000-0000-4000-8000-000000000001',
    '61110000-0000-4000-8000-000000000003', 'fictional-hash', null, '[]')
$$, 'PT409', 'The draft has changed', 'a stale revision cannot publish');
select lives_ok($$
  select public.publish_workspace_form('61110000-0000-4000-8000-000000000001',
    '61110000-0000-4000-8000-000000000002', 'fictional-hash', null, '[]')
$$, 'a validated current revision publishes');
select lives_ok($$
  select public.publish_workspace_form('61110000-0000-4000-8000-000000000001',
    '61110000-0000-4000-8000-000000000002', 'fictional-hash', null, '[]')
$$, 'retrying the same publication returns the receipt');
select is((select count(*) from public.form_versions where form_id = '61110000-0000-4000-8000-000000000001'),
  1::bigint, 'the retry creates no duplicate versions');
select is((select count(*) from public.form_tokens where form_id = '61110000-0000-4000-8000-000000000001'),
  1::bigint, 'the retry creates no duplicate links');
select is((select f.name from public.forms f join public.form_tokens t
  on t.form_id = f.id and t.form_version_id = f.latest_published_version_id
  where f.id = '61110000-0000-4000-8000-000000000001'),
  'Fictional workshop', 'the issued link, current version and live metadata agree');
select is((select name from public.form_versions where form_id = '61110000-0000-4000-8000-000000000001'),
  'Fictional workshop', 'the published version carries the respondent-facing name');

select lives_ok($$
  select public.issue_workspace_form_link('61110000-0000-4000-8000-000000000001',
    (select latest_published_version_id from public.forms where id = '61110000-0000-4000-8000-000000000001'),
    'fictional-hash', null, true)
$$, 'copying a current link can reuse its valid token');
select throws_ok($$
  select public.issue_workspace_form_link('61110000-0000-4000-8000-000000000001',
    (select latest_published_version_id from public.forms where id = '61110000-0000-4000-8000-000000000001'),
    'unknown-token', null, true)
$$, 'PT409', 'The share link is no longer available', 'a supplied cache token cannot create a new link');

update public.forms
set draft_name = 'Next workshop', draft_revision = '61110000-0000-4000-8000-000000000004'
where id = '61110000-0000-4000-8000-000000000001';
select throws_ok($$
  select public.publish_workspace_form('61110000-0000-4000-8000-000000000001',
    '61110000-0000-4000-8000-000000000004', 'fictional-hash', null, '[]')
$$, '23505', null, 'a link failure aborts publication');
select is((select count(*) from public.form_versions where form_id = '61110000-0000-4000-8000-000000000001'),
  1::bigint, 'a rolled back link insertion leaves no orphan published version');
select is((select name from public.forms where id = '61110000-0000-4000-8000-000000000001'),
  'Fictional workshop', 'a rolled back publish leaves the prior live form intact');

update public.forms set status = 'archived', archived_at = now() where id = '61110000-0000-4000-8000-000000000001';
select public.restore_workspace_form('61110000-0000-4000-8000-000000000001', null);
select is((select count(*) from public.form_tokens where form_id = '61110000-0000-4000-8000-000000000001' and revoked_at is null),
  0::bigint, 'restoring the draft does not reactivate earlier links');
select is((select status::text from public.forms where id = '61110000-0000-4000-8000-000000000001'),
  'draft', 'restoring an archived form returns it to authoring');

select is((select collection_min_version from public.forms where id = '61110000-0000-4000-8000-000000000001'),
  2, 'restoration excludes all versions from the retired collection');
select throws_ok($$
  select public.issue_workspace_form_link('61110000-0000-4000-8000-000000000001',
    (select latest_published_version_id from public.forms where id = '61110000-0000-4000-8000-000000000001'),
    'late-fictional-token', null)
$$, 'PT409', 'The current publication has changed', 'a stale share request cannot issue a link after restoration');
select is((select count(*) from public.form_tokens where token_hash = 'late-fictional-token'),
  0::bigint, 'the stale share cannot leave an active token behind');

insert into public.notes_folders (id, name, created_by)
select '61110000-0000-4000-8000-000000000005', 'Fictional retirement folder', id
from public.staff where user_id = '00000000-0000-0000-0000-000000000001';
update public.forms set folder_id = '61110000-0000-4000-8000-000000000005'
where id = '61110000-0000-4000-8000-000000000001';
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$
  select public.retire_business_record('folder', '61110000-0000-4000-8000-000000000005')
$$, '23514', 'Folder contains forms', 'a folder with an active form cannot retire');
reset role;
update public.forms set status = 'archived', archived_at = now() where id = '61110000-0000-4000-8000-000000000001';
set local role authenticated;
select public.retire_business_record('folder', '61110000-0000-4000-8000-000000000005');
select is((select folder_id from public.forms where id = '61110000-0000-4000-8000-000000000001'),
  null::uuid, 'retiring the folder keeps its archived form accessible at the root');

select throws_ok($$
  insert into public.form_responses (form_id, form_version_id, form_token_id, response_json)
  select form_id, form_version_id, id, '{}'::jsonb from public.form_tokens
  where form_id = '61110000-0000-4000-8000-000000000001'
$$, 'PT409', 'This form is no longer accepting responses', 'an in-flight ordinary token submission cannot commit after archive');

reset role;
insert into public.forms (id, name, draft_revision)
values ('61110000-0000-4000-8000-000000000010', 'Fictional large history',
  '61110000-0000-4000-8000-000000000011');
select public.publish_workspace_form('61110000-0000-4000-8000-000000000010',
  '61110000-0000-4000-8000-000000000011', 'large-history-v1', null,
  (select jsonb_agg(jsonb_build_object('id', n::text, 'type', 'short_text', 'title', n::text) order by n)
    from generate_series(1,1001) as n)) -> 'version' ->> 'version_number';
update public.forms set draft_revision = '61110000-0000-4000-8000-000000000012'
where id = '61110000-0000-4000-8000-000000000010';
select public.publish_workspace_form('61110000-0000-4000-8000-000000000010',
  '61110000-0000-4000-8000-000000000012', 'large-history-v2', null, '[{"id":"1001","type":"content"}]') -> 'version' ->> 'version_number';
update public.forms set draft_revision = '61110000-0000-4000-8000-000000000013'
where id = '61110000-0000-4000-8000-000000000010';
select isnt(
  public.publish_workspace_form('61110000-0000-4000-8000-000000000010',
    '61110000-0000-4000-8000-000000000013', 'large-history-v3', null,
    '[{"id":"1001","type":"short_text","title":"Recovered wording"}]') #>> '{version,blocks,0,id}',
  '1001', 'publication forks a revived question beyond the first thousand IDs even when a content block reused the ID');

select * from finish();
rollback;
