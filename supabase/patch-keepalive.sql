-- Keep-alive: one row that /api/keepalive (called daily by Vercel) updates, so the project always has recent
-- database activity and is not paused for inactivity. Only the service role can touch it (RLS on, no policies).
create table if not exists public.keepalive (
  id int primary key,
  pinged_at timestamptz not null default now()
);
alter table public.keepalive enable row level security;
revoke all on public.keepalive from anon, authenticated;
insert into public.keepalive (id) values (1) on conflict do nothing;

insert into _migrations (name) values ('patch-keepalive.sql') on conflict (name) do nothing;
