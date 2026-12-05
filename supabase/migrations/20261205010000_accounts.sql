-- Accounts: profile row on sign-up, save rate limit, notes never sync.

-- Every new auth user gets a profile (display name from GitHub/Google).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (user_id, display_name)
  values (
    new.id,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'user_name'), 40)
  )
  on conflict (user_id) do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Stale-write guard + rate limit: one write per slot every 5 seconds.
create or replace function public.saves_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.version <= old.version then
      raise exception 'stale save (have %, got %)', old.version, new.version using errcode = '40001';
    end if;
    if old.updated_at > now() - interval '5 seconds' then
      raise exception 'too many saves' using errcode = 'P0001', hint = 'rate_limited';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
