-- Online exams for SmartClass. Run in Supabase SQL Editor.
-- Existing installations can run this migration independently of database/setup.sql.

create table if not exists public.sc_exam_publications(
  id uuid primary key,
  exam_id uuid not null unique references public.sc_teacher_exams(id) on delete cascade,
  owner bigint not null references public.sc_users(id) on delete cascade,
  code text not null unique check (code ~ '^[A-Z0-9]{8}$'),
  duration_minutes integer not null default 0 check (duration_minutes between 0 and 180),
  shuffle_questions boolean not null default false,
  shuffle_options boolean not null default false,
  show_results boolean not null default true,
  integrity_monitoring boolean not null default false, screen_recording_enabled boolean not null default false,
  start_at bigint,
  end_at bigint,
  exam_body jsonb,
  active boolean not null default true,
  created bigint not null,
  updated bigint not null,
  check (start_at is null or end_at is null or end_at > start_at)
);
create index if not exists sc_exam_publications_owner on public.sc_exam_publications(owner, updated desc);

create table if not exists public.sc_exam_submissions(
  id uuid primary key,
  publication_id uuid not null references public.sc_exam_publications(id) on delete cascade,
  access_hash text not null unique,
  student_name text not null check (length(student_name) between 2 and 80),
  class_name text not null default '',
  started_at bigint not null,
  deadline_at bigint,
  submitted_at bigint,
  presentation jsonb not null,
  answers jsonb not null default '{}'::jsonb,
  manual_scores jsonb not null default '{}'::jsonb,
  auto_score numeric not null default 0,
  manual_score numeric not null default 0,
  max_score numeric not null,
  status text not null default 'in_progress' check (status in ('in_progress','needs_review','graded')),
  elapsed_seconds integer not null default 0
);
create index if not exists sc_exam_submissions_publication on public.sc_exam_submissions(publication_id, submitted_at desc);

alter table public.sc_exam_publications add column if not exists integrity_monitoring boolean not null default false;
alter table public.sc_exam_publications add column if not exists screen_recording_enabled boolean not null default false;
create table if not exists public.sc_exam_integrity_events(
  id uuid primary key,
  publication_id uuid not null references public.sc_exam_publications(id) on delete cascade,
  submission_id uuid not null references public.sc_exam_submissions(id) on delete cascade,
  event_type text not null check (event_type in ('tab_hidden','window_blur','connection_lost','connection_restored')),
  occurred_at bigint not null
);
alter table public.sc_exam_integrity_events drop constraint if exists sc_exam_integrity_events_event_type_check;
alter table public.sc_exam_integrity_events add constraint sc_exam_integrity_events_event_type_check check (event_type in ('tab_hidden','window_blur','connection_lost','connection_restored'));
create index if not exists sc_exam_integrity_submission on public.sc_exam_integrity_events(submission_id, occurred_at);
create index if not exists sc_exam_integrity_publication on public.sc_exam_integrity_events(publication_id, occurred_at);

-- Keep an immutable copy of the exact exam shown to students. Existing rows are backfilled.
alter table public.sc_exam_publications add column if not exists exam_body jsonb;
update public.sc_exam_publications p set exam_body=e.body from public.sc_teacher_exams e where e.id=p.exam_id and p.exam_body is null;

alter table public.sc_exam_publications enable row level security;
alter table public.sc_exam_submissions enable row level security;
alter table public.sc_exam_integrity_events enable row level security;
revoke all on public.sc_exam_publications, public.sc_exam_submissions, public.sc_exam_integrity_events from public, anon, authenticated;
grant all on public.sc_exam_publications, public.sc_exam_submissions, public.sc_exam_integrity_events to service_role;

-- Upgrade existing installations so fractional total marks are preserved.
alter table public.sc_exam_submissions alter column max_score type numeric using max_score::numeric;

-- Track the last accepted heartbeat, saved answer, focus event or submission for the teacher's live roster.
alter table public.sc_exam_submissions add column if not exists last_activity bigint not null default 0;
update public.sc_exam_submissions set last_activity=coalesce(submitted_at,started_at) where last_activity=0;


-- Private screen-recording metadata; real files live in Supabase Storage.
create table if not exists public.sc_exam_recordings(
 id uuid primary key,
 publication_id uuid not null references public.sc_exam_publications(id) on delete cascade,
 submission_id uuid not null unique references public.sc_exam_submissions(id) on delete cascade,
 storage_path text not null unique,
 mime_type text not null default 'video/webm',
 size_bytes bigint not null default 0 check(size_bytes>=0),
 duration_seconds integer check(duration_seconds is null or duration_seconds>=0),
 status text not null default 'pending' check(status in ('pending','uploading','ready','failed','deleted')),
 consent_at bigint not null,
 consent_scope text not null default 'screen_and_system_audio',
 created_at bigint not null,
 uploaded_at bigint,
 is_demo boolean not null default false
);
create index if not exists sc_exam_recordings_publication on public.sc_exam_recordings(publication_id,created_at desc);
alter table public.sc_exam_recordings enable row level security;
revoke all on public.sc_exam_recordings from public,anon,authenticated;
grant all on public.sc_exam_recordings to service_role;
