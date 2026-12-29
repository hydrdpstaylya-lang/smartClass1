-- Server-side Raiva workspace. The browser never accesses this table directly.
-- Access is restricted to the SmartClass server using its service-role key.
create table if not exists public.sc_raiva_workspace (
  user_id bigint primary key references public.sc_users(id) on delete cascade,
  workspace jsonb not null default '{}'::jsonb,
  revision integer not null default 1 check (revision >= 1),
  updated_at timestamptz not null default now(),
  constraint sc_raiva_workspace_object check (jsonb_typeof(workspace) = 'object'),
  constraint sc_raiva_workspace_size check (pg_column_size(workspace) <= 300000)
);

alter table public.sc_raiva_workspace enable row level security;
revoke all on table public.sc_raiva_workspace from anon, authenticated;
grant select, insert, update, delete on table public.sc_raiva_workspace to service_role;
