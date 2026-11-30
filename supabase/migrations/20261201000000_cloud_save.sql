-- Cloudy cloud save + purchases ledger.
-- Rules: RLS on every table, rows scoped to auth.uid(), UTC timestamps,
-- purchases are idempotent on (provider, provider_ref) and written only by
-- the service role (payment webhook), never by the client.

create table public.profiles (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 40),
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

-- One snapshot per device save slot; payload is the game/farm/settings JSON
-- the app already keeps in SQLite. Clipboard, inbox and agent events never sync.
create table public.saves (
  user_id    uuid not null references auth.users (id) on delete cascade,
  slot       text not null check (slot in ('game', 'farm', 'settings', 'wardrobe')),
  payload    jsonb not null check (pg_column_size(payload) <= 262144),
  version    integer not null default 1 check (version > 0),
  device_id  text not null check (char_length(device_id) <= 64),
  updated_at timestamptz not null default now(),
  primary key (user_id, slot)
);

create table public.purchases (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references auth.users (id) on delete set null,
  provider     text not null check (provider in ('polar', 'paddle', 'msstore')),
  provider_ref text not null,
  sku          text not null,
  status       text not null check (status in ('paid', 'refunded', 'revoked')),
  created_at   timestamptz not null default now(),
  unique (provider, provider_ref)
);
create index purchases_user_idx on public.purchases (user_id);

alter table public.profiles  enable row level security;
alter table public.saves     enable row level security;
alter table public.purchases enable row level security;

create policy "own profile read"   on public.profiles for select to authenticated using ((select auth.uid()) = user_id);
create policy "own profile insert" on public.profiles for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own profile update" on public.profiles for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy "own saves read"   on public.saves for select to authenticated using ((select auth.uid()) = user_id);
create policy "own saves insert" on public.saves for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own saves update" on public.saves for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own saves delete" on public.saves for delete to authenticated using ((select auth.uid()) = user_id);

-- Clients may only read their own purchases; inserts come from the webhook (service role bypasses RLS).
create policy "own purchases read" on public.purchases for select to authenticated using ((select auth.uid()) = user_id);

-- Stale-write guard: a save only lands if it is newer than what's stored.
create or replace function public.saves_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.version <= old.version then
    raise exception 'stale save (have %, got %)', old.version, new.version using errcode = '40001';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger saves_guard before insert or update on public.saves
  for each row execute function public.saves_guard();
