-- Explicit projections keep credentials, internal state and private binary destinations outside reporting.
create view admin_reporting.interviews with (security_barrier=true) as
select t.id, t.updated_at, t.data->>'name' as name
from public.interviews t;
grant select on admin_reporting.interviews to admin_reporting_reader;

create view admin_reporting.interview_rounds with (security_barrier=true) as
select t.id, t.interview_id, t.student_ids, t.tutor_ids, t.updated_at, t.data->>'name' as name, t.data->>'phase' as phase, nullif(t.data->>'startedAt','')::timestamptz as started_at
from public.interview_rounds t
where t.data->>'deletedAt' is null;
grant select on admin_reporting.interview_rounds to admin_reporting_reader;

create view admin_reporting.interview_stations with (security_barrier=true) as
select t.id, t.name, t.category_id, t.maximum_points, t.prompt, t.publication_status, t.archived, t.updated_at
from public.interview_stations t;
grant select on admin_reporting.interview_stations to admin_reporting_reader;

create view admin_reporting.interview_questions with (security_barrier=true) as
select t.id, t.station_id, t.position, t.question, t.rubric, t.rubric_version, t.suggested_time_seconds, t.tag_ids, t.archived, t.updated_at
from public.interview_questions t;
grant select on admin_reporting.interview_questions to admin_reporting_reader;

create view admin_reporting.interview_categories with (security_barrier=true) as
select t.id, t.name, t.parent_id
from public.interview_categories t;
grant select on admin_reporting.interview_categories to admin_reporting_reader;

create view admin_reporting.interview_tags with (security_barrier=true) as
select t.id, t.name
from public.interview_tags t;
grant select on admin_reporting.interview_tags to admin_reporting_reader;

create view admin_reporting.interview_rubric_revisions with (security_barrier=true) as
select t.question_id, t.version, t.actor_id, t.rubric, t.created_at
from public.interview_rubric_revisions t;
grant select on admin_reporting.interview_rubric_revisions to admin_reporting_reader;

create view admin_reporting.interview_scores with (security_barrier=true) as
select t.id as round_id, a.position as attempt_position, (a.value->>'studentId')::uuid as student_id, a.value->>'stationId' as station_assignment_id, nullif(a.value->>'score','')::numeric as score, a.value->>'notAssessedReason' as not_assessed_reason
from public.interview_rounds t cross join lateral jsonb_array_elements(case when jsonb_typeof(t.data->'attempts')='array' then t.data->'attempts' else '[]'::jsonb end) with ordinality as a(value, position)
where t.data->>'deletedAt' is null;
grant select on admin_reporting.interview_scores to admin_reporting_reader;

create view admin_reporting.interview_result_releases with (security_barrier=true) as
select t.round_id, t.student_id, t.revision, t.released_by, t.created_at, nullif(t.snapshot->>'score','')::numeric as score, nullif(t.snapshot->>'possiblePoints','')::numeric as possible_points
from public.interview_result_releases t;
grant select on admin_reporting.interview_result_releases to admin_reporting_reader;

create view admin_reporting.interview_performance_reviews with (security_barrier=true) as
select t.id, t.student_id, t.author_id, t.title, t.body, t.review_date, t.template_name, t.version, t.updated_at
from public.interview_performance_reviews t;
grant select on admin_reporting.interview_performance_reviews to admin_reporting_reader;

create view admin_reporting.interview_performance_review_releases with (security_barrier=true) as
select t.review_id, t.revision, t.created_at
from public.interview_performance_review_releases t;
grant select on admin_reporting.interview_performance_review_releases to admin_reporting_reader;

create view admin_reporting.interview_recordings with (security_barrier=true) as
select t.id, t.round_id, t.attempt_id, t.kind, t.state, t.started_at, t.created_at, t.expires_at
from public.interview_recordings t;
grant select on admin_reporting.interview_recordings to admin_reporting_reader;

create view admin_reporting.onboarding_journeys with (security_barrier=true) as
select t.id, t.contact_id, t.student_id, t.enquiry_parent_id, t.label, t.enquiry_at, t.is_returning, t.historical, t.next_contact_at, t.closed_at, t.closure_reason, t.created_at
from public.onboarding_journeys t;
grant select on admin_reporting.onboarding_journeys to admin_reporting_reader;

create view admin_reporting.onboarding_enquiry_submissions with (security_barrier=true) as
select t.id, t.source_kind, t.source_id, t.result->'journeyIds' as journey_ids, t.result->'sessionIds' as session_ids
from public.onboarding_enquiry_submissions t;
grant select on admin_reporting.onboarding_enquiry_submissions to admin_reporting_reader;

create view admin_reporting.onboarding_enquiry_messages with (security_barrier=true) as
select t.journey_id, t.message_id
from public.onboarding_enquiry_messages t;
grant select on admin_reporting.onboarding_enquiry_messages to admin_reporting_reader;

create view admin_reporting.onboarding_email_links with (security_barrier=true) as
select t.journey_id, t.email_id, t.purpose
from public.onboarding_email_links t;
grant select on admin_reporting.onboarding_email_links to admin_reporting_reader;

create view admin_reporting.onboarding_emails with (security_barrier=true) as
select t.id, t.conversation_id, t.direction, t.subject, t.sender, t.body_text, t.occurred_at, t.delivery_status, t.ignored
from public.onboarding_emails t;
grant select on admin_reporting.onboarding_emails to admin_reporting_reader;

create view admin_reporting.email_threads with (security_barrier=true) as
select t.id, t.assigned_staff_id, t.assigned_at, t.created_at
from public.email_threads t;
grant select on admin_reporting.email_threads to admin_reporting_reader;

create view admin_reporting.email_messages with (security_barrier=true) as
select t.id, t.thread_id, t.occurred_at, t.data->>'subject' as subject, t.data->>'bodyText' as body_text, t.data->>'sender' as sender, nullif(t.data->>'sentAt','')::timestamptz as sent_at, nullif(t.data->>'receivedAt','')::timestamptz as received_at
from public.email_messages t
where not t.removed and t.data->>'draft' is distinct from 'true';
grant select on admin_reporting.email_messages to admin_reporting_reader;

create view admin_reporting.email_record_links with (security_barrier=true) as
select t.thread_id, t.record_type, t.record_id, t.source
from public.email_record_links t;
grant select on admin_reporting.email_record_links to admin_reporting_reader;

create view admin_reporting.session_lesson_plans with (security_barrier=true) as
select t.session_id, t.revision, t.updated_at, t.updated_by
from public.session_lesson_plans t;
grant select on admin_reporting.session_lesson_plans to admin_reporting_reader;

create view admin_reporting.session_lesson_plan_topics with (security_barrier=true) as
select t.session_id, t.topic_id
from public.session_lesson_plan_topics t;
grant select on admin_reporting.session_lesson_plan_topics to admin_reporting_reader;

create view admin_reporting.session_lesson_plan_files with (security_barrier=true) as
select t.session_id, t.topics_file_id as topic_file_id
from public.session_lesson_plan_files t;
grant select on admin_reporting.session_lesson_plan_files to admin_reporting_reader;

create view admin_reporting.teaching_documents with (security_barrier=true) as
select t.id, t.document_id, t.owner_staff_id, t.session_id, t.tutor_log_id, t.file_id, t.filename, t.purpose, t.state, t.size_bytes, t.created_at, t.published_at
from public.teaching_documents t
where t.deleted_at is null;
grant select on admin_reporting.teaching_documents to admin_reporting_reader;

create view admin_reporting.teaching_document_students with (security_barrier=true) as
select t.document_id, t.student_id
from public.teaching_document_students t;
grant select on admin_reporting.teaching_document_students to admin_reporting_reader;

create view admin_reporting.teaching_log_submissions with (security_barrier=true) as
select t.id, t.session_id, t.tutor_log_id, t.owner_staff_id, t.created_at
from public.teaching_log_submissions t;
grant select on admin_reporting.teaching_log_submissions to admin_reporting_reader;

create view admin_reporting.teaching_workspace_resources with (security_barrier=true) as
select t.session_id, t.item_id, t.owner_staff_id, t.worksheet_artifact_id, t.solutions_artifact_id, t.created_at
from public.teaching_workspace_resources t;
grant select on admin_reporting.teaching_workspace_resources to admin_reporting_reader;

create view admin_reporting.flashcards with (security_barrier=true) as
select t.id, t.topic_id, t.card_type, t.cloze_text, t.image_alt_text, t.created_at, t.updated_at
from public.flashcards t
where t.deleted_at is null;
grant select on admin_reporting.flashcards to admin_reporting_reader;

create view admin_reporting.flashcard_review_cards with (security_barrier=true) as
select t.id, t.flashcard_id, t.cloze_index, t.created_at
from public.flashcard_review_cards t
where t.deleted_at is null;
grant select on admin_reporting.flashcard_review_cards to admin_reporting_reader;

create view admin_reporting.flashcard_study_presets with (security_barrier=true) as
select t.id, t.name, t.is_default, t.created_at, t.archived_at
from public.flashcard_study_presets t;
grant select on admin_reporting.flashcard_study_presets to admin_reporting_reader;

create view admin_reporting.student_flashcard_review_states with (security_barrier=true) as
select t.id, t.student_id, t.review_card_id, t.state, t.due_at, t.reps, t.lapses, t.last_reviewed_at, t.updated_at
from public.student_flashcard_review_states t;
grant select on admin_reporting.student_flashcard_review_states to admin_reporting_reader;

create view admin_reporting.student_flashcard_review_logs with (security_barrier=true) as
select t.id, t.student_id, t.review_card_id, t.preset_id, t.action, t.rating, t.answered_at, t.recorded_at, t.undone_at
from public.student_flashcard_review_logs t;
grant select on admin_reporting.student_flashcard_review_logs to admin_reporting_reader;

create view admin_reporting.correspondence with (security_barrier=true) as
select m.id::text as id, 'message'::text as channel, m.conversation_id::text as thread_id,
  coalesce(m.received_at,m.sent_at,m.created_at) as occurred_at, lower(m.direction::text) as direction,
  null::text as subject, m.body as body_text,
  coalesce(links.student_ids,'[]'::jsonb) as linked_students
from public.messages m
left join public.conversations c on c.id=m.conversation_id
left join public.contacts contact on contact.id=c.contact_id
left join lateral (
  select jsonb_agg(link.student_id) as student_ids
  from (
    select contact.student_id where contact.student_id is not null
    union
    select ps.student_id from public.parents_students ps where ps.parent_id=contact.parent_id
  ) link
) links on true
where not coalesce(m.is_reaction,false)
union all
select e.id::text, 'email', e.thread_id::text, e.occurred_at,
  case
    when e.sender is null or not exists (select 1 from public.email_mailbox_identity) then 'unknown'
    when exists (select 1 from public.email_mailbox_identity mb where lower(mb.address)=lower(e.sender)) then 'outbound'
    else 'inbound'
  end,
  e.subject, e.body_text, coalesce(links.student_ids,'[]'::jsonb)
from admin_reporting.email_messages e
left join lateral (
  select jsonb_agg(link.student_id) as student_ids
  from (
    select er.record_id as student_id from public.email_record_links er
      where er.thread_id=e.thread_id and er.record_type='student'
    union
    select ps.student_id from public.email_record_links er
      join public.parents_students ps on ps.parent_id=er.record_id
      where er.thread_id=e.thread_id and er.record_type='parent'
    union
    select j.student_id from public.onboarding_email_links l
      join public.onboarding_journeys j on j.id=l.journey_id
      where l.email_id=e.id and j.student_id is not null
  ) link
) links on true
union all
select e.id::text, 'onboarding_email', e.conversation_id::text, e.occurred_at,
  e.direction::text, e.subject, e.body_text, coalesce(links.student_ids,'[]'::jsonb)
from public.onboarding_emails e
left join lateral (
  select jsonb_agg(distinct j.student_id) filter (where j.student_id is not null) as student_ids
  from public.onboarding_email_links l join public.onboarding_journeys j on j.id=l.journey_id where l.email_id=e.id
) links on true
where not e.ignored
  and not exists (select 1 from admin_reporting.email_messages shared where shared.id=e.id);
grant select on admin_reporting.correspondence to admin_reporting_reader;
