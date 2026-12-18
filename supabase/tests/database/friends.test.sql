-- Friends (mutual follows)
begin;
select plan(11);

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

-- friends: mutual follows
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'follows')$$, 'alice follows bobby');
select is((select count(*)::int from public.user_friends), 0, 'a one-way follow is not a friendship');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'follows')$$, 'bobby follows back');
select is((select count(*)::int from public.user_friends where user_id = '00000000-0000-0000-0000-000000000001' and friend_id = '00000000-0000-0000-0000-000000000002'), 1, 'alice sees bobby as a friend');
select is((select count(*)::int from public.user_friends where user_id = '00000000-0000-0000-0000-000000000002' and friend_id = '00000000-0000-0000-0000-000000000001'), 1, 'bobby sees alice as a friend');
select tests.reset();
select is((select friends_since from public.user_friends where user_id = '00000000-0000-0000-0000-000000000001'),
          (select max(created_at) from public.user_connections), 'friends_since is the later of the two follows');
insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'mutes'), ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'follows');
select is((select count(*)::int from public.user_friends where user_id = '00000000-0000-0000-0000-000000000001'), 1, 'a different relationship back is not a friendship');
select tests.as_anon();
select is((select count(*)::int from public.user_friends), 0, 'anon sees no friendships');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.user_friends), 0, 'others cannot see a friendship they are not in');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$delete from public.user_connections where user_a_id = '00000000-0000-0000-0000-000000000002' and user_b_id = '00000000-0000-0000-0000-000000000001'$$, 'bobby unfollows');
select is((select count(*)::int from public.user_friends where user_id = '00000000-0000-0000-0000-000000000001'), 0, 'unfollowing ends the friendship');
select tests.reset();

select * from finish();
rollback;
