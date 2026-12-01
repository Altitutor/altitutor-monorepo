-- Keep the verified origin of a staff commitment independently of model caches
-- and thread pagination. Only the authorized server endpoint reconciles it.
create table public.admin_quick_reply_follow_through (
  scope_hash text not null check (length(scope_hash) = 64),
  source_id text not null,
  source_at timestamptz not null,
  recipient_hash text,
  sender_id uuid,
  student_id uuid not null,
  session_id uuid not null,
  kind text not null check (kind in ('absence', 'replacement')),
  promised_at timestamptz,
  promised_class text,
  closed_at timestamptz,
  primary key (scope_hash, source_id)
);

create index admin_quick_reply_follow_through_open
  on public.admin_quick_reply_follow_through (scope_hash, source_at desc) where closed_at is null;

create unique index admin_quick_reply_follow_through_open_session
  on public.admin_quick_reply_follow_through (scope_hash, student_id, session_id, kind) where closed_at is null;

alter table public.admin_quick_reply_follow_through enable row level security;
revoke all on public.admin_quick_reply_follow_through from public, anon, authenticated;
grant select, insert, update on public.admin_quick_reply_follow_through to service_role;
