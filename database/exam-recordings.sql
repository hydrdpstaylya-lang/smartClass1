-- Run once in Supabase SQL Editor for an existing SmartClass database.
-- The bucket is private. All real file operations are performed by the server
-- using the service-role secret; never expose that key to the browser.
alter table public.sc_exam_publications
 add column if not exists screen_recording_enabled boolean not null default false;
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
create index if not exists sc_exam_recordings_submission on public.sc_exam_recordings(submission_id);
alter table public.sc_exam_recordings enable row level security;
revoke all on public.sc_exam_recordings from public,anon,authenticated;
grant all on public.sc_exam_recordings to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('exam-recordings','exam-recordings',false,41943040,array['video/webm','video/mp4','video/quicktime'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
