-- ============================================================
-- 티끌모아 - Supabase 테이블 생성 스크립트
--
-- Supabase 대시보드 → SQL Editor 에 붙여넣고 Run 하세요.
-- 여러 번 실행해도 안전합니다.
-- ============================================================

create table if not exists public.goals (
  id            text primary key,
  user_id       uuid not null references auth.users(id) on delete cascade,
  name          text not null,
  target        bigint not null default 0,
  photo         text,
  status        text not null default 'waiting',
  celebrated_at bigint,
  completed_at  bigint,
  created_at    bigint not null default 0,
  updated_at    bigint not null default 0,
  deleted       boolean not null default false
);

create table if not exists public.entries (
  id          text primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  goal_id     text,
  type        text not null,
  date        text not null,
  amount      bigint not null default 0,
  spent       bigint,
  budget      bigint,
  description text,
  planned     bigint,
  actual      bigint,
  created_at  bigint not null default 0,
  updated_at  bigint not null default 0,
  deleted     boolean not null default false
);

create table if not exists public.settings (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  daily_budget   bigint not null default 0,
  notify_enabled boolean not null default false,
  notify_time    text not null default '21:00',
  updated_at     bigint not null default 0
);

-- 이전 버전에서 올라오는 경우를 위한 컬럼 보강
alter table public.settings add column if not exists notify_enabled boolean not null default false;
alter table public.settings add column if not exists notify_time    text not null default '21:00';

-- ------------------------------------------------------------
-- 행 수준 보안(RLS)
-- 익명 로그인 사용자도 auth.uid() 를 가지므로, 본인 행만 접근 가능합니다.
-- 이 정책 덕분에 anon key 가 공개되어도 남의 기록은 볼 수 없습니다.
-- ------------------------------------------------------------
alter table public.goals    enable row level security;
alter table public.entries  enable row level security;
alter table public.settings enable row level security;

drop policy if exists "own goals"    on public.goals;
drop policy if exists "own entries"  on public.entries;
drop policy if exists "own settings" on public.settings;

create policy "own goals" on public.goals for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own entries" on public.entries for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own settings" on public.settings for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create index if not exists goals_user_updated   on public.goals(user_id, updated_at);
create index if not exists entries_user_updated on public.entries(user_id, updated_at);
create index if not exists entries_user_date    on public.entries(user_id, date);
