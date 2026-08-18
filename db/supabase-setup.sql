-- 용돈모아 테이블 생성 스크립트
create table if not exists public.goals (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  target bigint not null default 0,
  photo text,
  status text not null default 'waiting',
  celebrated_at bigint,
  completed_at bigint,
  created_at bigint not null default 0,
  updated_at bigint not null default 0,
  deleted boolean not null default false
);

create table if not exists public.entries (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  goal_id text,
  type text not null,
  date text not null,
  amount bigint not null default 0,
  spent bigint, budget bigint,
  description text, planned bigint, actual bigint,
  created_at bigint not null default 0,
  updated_at bigint not null default 0,
  deleted boolean not null default false
);

create table if not exists public.settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  daily_budget bigint not null default 0,
  updated_at bigint not null default 0
);

alter table public.goals enable row level security;
alter table public.entries enable row level security;
alter table public.settings enable row level security;

drop policy if exists "own goals" on public.goals;
drop policy if exists "own entries" on public.entries;
drop policy if exists "own settings" on public.settings;

create policy "own goals" on public.goals for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own entries" on public.entries for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own settings" on public.settings for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists goals_user_updated on public.goals(user_id, updated_at);
create index if not exists entries_user_updated on public.entries(user_id, updated_at);