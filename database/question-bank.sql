-- Teacher-owned reusable question bank. All writes go through the authenticated server API.
create table if not exists public.sc_exam_question_bank(
 id uuid primary key,
 owner bigint not null references public.sc_users(id) on delete cascade,
 subject text not null,
 grade integer not null check(grade between 1 and 9),
 topic text not null default '',
 prompt_key text not null,
 question jsonb not null check(jsonb_typeof(question)='object'),
 tags jsonb not null default '[]'::jsonb check(jsonb_typeof(tags)='array'),
 created bigint not null,
 updated bigint not null,
 unique(owner,prompt_key)
);
create index if not exists sc_exam_question_bank_owner on public.sc_exam_question_bank(owner,updated desc);
alter table public.sc_exam_question_bank enable row level security;
revoke all on public.sc_exam_question_bank from public,anon,authenticated;
grant all on public.sc_exam_question_bank to service_role;
