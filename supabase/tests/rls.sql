-- RLS checks. Run against a Supabase project (SQL editor or MCP execute_sql).
-- Wrapped in a transaction and rolled back, so nothing is left behind.
begin;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test.local'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';
insert into public.saves (user_id, slot, payload, version, device_id)
  values ('00000000-0000-0000-0000-00000000000a', 'game', '{}', 1, 'pc1');

-- A cannot write as B.
do $$ begin
  insert into public.saves (user_id, slot, payload, version, device_id)
    values ('00000000-0000-0000-0000-00000000000b', 'game', '{}', 1, 'pc1');
  raise exception 'FAIL: wrote another user''s save';
exception when insufficient_privilege then null;
end $$;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}';
-- B sees nothing of A's.
do $$ begin
  if (select count(*) from public.saves) <> 0 then raise exception 'FAIL: B can read A''s saves'; end if;
  update public.saves set version = 99 where user_id = '00000000-0000-0000-0000-00000000000a';
  if found then raise exception 'FAIL: B updated A''s save'; end if;
end $$;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';
-- A reads its own save; a stale version is rejected.
do $$ begin
  if (select count(*) from public.saves) <> 1 then raise exception 'FAIL: A cannot read own save'; end if;
  update public.saves set version = 1, updated_at = now() - interval '1 minute' where slot = 'game';
  raise exception 'FAIL: stale save accepted';
exception when serialization_failure then null;
end $$;

-- Anonymous users see nothing.
set local role anon;
do $$ begin
  if (select count(*) from public.saves) <> 0 then raise exception 'FAIL: anon can read saves'; end if;
end $$;

reset role;
do $$ begin
  if (select count(*) from public.profiles where user_id = '00000000-0000-0000-0000-00000000000a') <> 1 then
    raise exception 'FAIL: profile not created on sign-up';
  end if;
end $$;
rollback;
select 'RLS checks passed' as result, (select count(*) from auth.users where email like '%@test.local') as leftover_test_users;
