-- Onboarding and user_profiles rules
begin;
select plan(21);

-- test helpers (rolled back with the rest of the transaction)
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;
create function tests.act_as(p_user uuid) returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $f$;
create function tests.as_anon() returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
end $f$;
create function tests.as_service() returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  set local role service_role;
end $f$;
create function tests.reset() returns void language plpgsql as $f$
begin
  reset role;
end $f$;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'a@example.com'),
  ('00000000-0000-0000-0000-000000000002', 'b@example.com'),
  ('00000000-0000-0000-0000-000000000003', 'c@example.com'),
  ('00000000-0000-0000-0000-000000000005', 'e@example.com'),
  ('00000000-0000-0000-0000-000000000006', 'f@example.com');

-- onboarding: authenticated user creates their own profile
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000001', 'alice')$$,
  'user can create own profile');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', 'bobby')$$,
  '42501', null, 'user cannot create a profile for someone else');

select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', 'Bobby')$$,
  '23514', null, 'uppercase username rejected');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', 'bo')$$,
  '23514', null, 'username shorter than 3 rejected');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', 'bob smith')$$,
  '23514', null, 'username with a space rejected');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', 'a__')$$,
  '23514', null, 'username rejected: fewer than two letters or digits');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', '...')$$,
  '23514', null, 'username rejected: only dots');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', '_._')$$,
  '23514', null, 'username rejected: only separators');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', '.bob')$$,
  '23514', null, 'username rejected: leading dot');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', 'bob.')$$,
  '23514', null, 'username rejected: trailing dot');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', 'bo..b')$$,
  '23514', null, 'username rejected: two dots in a row');
select tests.reset();
select lives_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000005', 'a_b')$$,
  'two letters with a separator between is fine');
select lives_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000006', '_j.d_')$$,
  'leading and trailing underscores are fine');
delete from public.user_profiles where id in ('00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000006');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', 'admin')$$,
  '23514', null, 'reserved username rejected');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', 'alice')$$,
  '23505', null, 'duplicate username rejected');
select lives_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000002', 'bob.b_2')$$,
  'valid username with dot and underscore accepted');

-- immutability
select throws_ok($$update public.user_profiles set username = 'robert' where id = '00000000-0000-0000-0000-000000000002'$$,
  '42501', null, 'client cannot change username');
select tests.reset();
select throws_ok($$update public.user_profiles set username = 'robert' where id = '00000000-0000-0000-0000-000000000002'$$,
  '42501', 'username cannot be changed', 'trigger blocks username change even for the owner role');

-- no delete for clients
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok($$delete from public.user_profiles where id = '00000000-0000-0000-0000-000000000002'$$,
  '42501', null, 'client cannot delete a profile');

-- public read
select tests.as_anon();
select is((select count(*)::int from public.user_profiles), 2, 'anon can read profiles');
select throws_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000003', 'carol')$$,
  '42501', null, 'anon cannot create a profile');
select tests.reset();

select * from finish();
rollback;
