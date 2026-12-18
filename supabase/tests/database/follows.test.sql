-- Follows (user_connections)
begin;
select plan(15);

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
  ('00000000-0000-0000-0000-000000000003', 'c@example.com');
insert into public.user_profiles (id, username) values
  ('00000000-0000-0000-0000-000000000001', 'alice'),
  ('00000000-0000-0000-0000-000000000002', 'bobby'),
  ('00000000-0000-0000-0000-000000000003', 'carol');
-- connections
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'follows')$$, 'user can follow');
select lives_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'blocks')$$, 'other relationship strings are accepted');
select throws_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'follows')$$, '23514', null, 'cannot follow yourself');
select throws_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship, created_at) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'follows', now() - interval '1 year')$$, '42501', null, 'clients cannot set created_at on connections');
select throws_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'follows')$$, '23505', null, 'duplicate follow rejected');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'follows')$$, '42501', null, 'cannot create a connection as someone else');
select is((select count(*)::int from public.user_connections), 1, 'the followed user sees the follow but not private relationships');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.user_connections where relationship = 'follows'), 0, 'others cannot see follows between two other users');
select lives_ok($$delete from public.user_connections$$, 'delete by another user runs without error');
select tests.reset();
select is((select count(*)::int from public.user_connections), 2, 'others cannot remove a connection');
select tests.as_anon();
select is((select count(*)::int from public.user_connections), 0, 'anon sees no connections');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.user_connections), 2, 'owner sees all own connections');
select lives_ok($$delete from public.user_connections where relationship = 'follows'$$, 'unfollow works');
select is((select count(*)::int from public.user_connections), 1, 'unfollow removes the row');
select tests.reset();
select ok((select bool_and(created_at > now() - interval '1 hour') from public.user_connections), 'connections record created_at');
select tests.reset();

select * from finish();
rollback;
