-- Игротека: таблица для синхронизации между устройствами.
-- Скопируйте весь этот текст в Supabase → SQL Editor и нажмите Run.
-- Запускать повторно безопасно.

create table if not exists public.games (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at bigint not null,
  deleted boolean not null default false,
  synced_at timestamptz not null default now()
);

create index if not exists games_user_synced_idx on public.games (user_id, synced_at);

alter table public.games enable row level security;

-- Каждый видит и меняет только свои записи
drop policy if exists "games_select_own" on public.games;
drop policy if exists "games_insert_own" on public.games;
drop policy if exists "games_update_own" on public.games;
drop policy if exists "games_delete_own" on public.games;

create policy "games_select_own" on public.games
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "games_insert_own" on public.games
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "games_update_own" on public.games
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "games_delete_own" on public.games
  for delete to authenticated using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.games to authenticated;

-- Время последнего изменения на сервере ставится автоматически
create or replace function public.games_set_synced_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.synced_at := now();
  return new;
end;
$$;

drop trigger if exists games_set_synced_at on public.games;
create trigger games_set_synced_at
  before insert or update on public.games
  for each row execute function public.games_set_synced_at();

-- ===== Профиль: имя и аватарка (одинаковые на всех устройствах) =====

create table if not exists public.profiles (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  nickname text check (char_length(nickname) <= 60),
  avatar text check (char_length(avatar) <= 200000),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_insert_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;
drop policy if exists "profiles_delete_own" on public.profiles;

create policy "profiles_select_own" on public.profiles
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "profiles_update_own" on public.profiles
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "profiles_delete_own" on public.profiles
  for delete to authenticated using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.profiles to authenticated;
