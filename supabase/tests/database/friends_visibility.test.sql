-- Friends-only posts: the author's friends (mutual follows) see them, nobody else
begin;
select plan(16);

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
create function tests.reset() returns void language plpgsql as $f$
begin
  reset role;
  perform set_config('request.headers', '', true);
end $f$;
create function tests.asking_for(p_post uuid) returns void language plpgsql as $f$
begin
  perform set_config('request.headers', json_build_object('x-post-id', p_post)::text, true);
end $f$;
create function tests.sees_friends_post() returns boolean language sql as $f$
  select exists (select 1 from public.posts where id = '10000000-0000-0000-0000-000000000001')
$f$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

-- alice <-> bobby are friends; carol follows alice, alice doesn't follow back; dave follows nobody
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'a@example.com'),
  ('00000000-0000-0000-0000-000000000002', 'b@example.com'),
  ('00000000-0000-0000-0000-000000000003', 'c@example.com'),
  ('00000000-0000-0000-0000-000000000004', 'd@example.com');
insert into public.user_profiles (id, username) values
  ('00000000-0000-0000-0000-000000000001', 'alice'),
  ('00000000-0000-0000-0000-000000000002', 'bobby'),
  ('00000000-0000-0000-0000-000000000003', 'carol'),
  ('00000000-0000-0000-0000-000000000004', 'dave');
insert into public.user_connections (user_a_id, user_b_id, relationship) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'follows'),
  ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'follows'),
  ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'follows');
insert into public.posts (id, user_id, type, status, content, visibility) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'for friends #close', 'friends');
insert into public.comments (id, post_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'hello friends');

select tests.act_as('00000000-0000-0000-0000-000000000001');
select ok(tests.sees_friends_post(), 'the author sees their friends post');
select tests.reset();

select tests.act_as('00000000-0000-0000-0000-000000000002');
select ok(tests.sees_friends_post(), 'a friend sees it');
select is((select count(*)::int from public.post_tags), 1, 'and its tags');
select is((select count(*)::int from public.comments), 1, 'and its comments');
select lives_ok($$insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002')$$, 'a friend can like it');
select lives_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'hi')$$, 'and comment on it');
select tests.reset();

select tests.act_as('00000000-0000-0000-0000-000000000003');
select ok(not tests.sees_friends_post(), 'a one-way follower does not see it');
select is((select count(*)::int from public.comments), 0, 'nor its comments');
select throws_ok($$insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003')$$, '42501', null, 'nor like it');
select tests.asking_for('10000000-0000-0000-0000-000000000001');
select ok(not tests.sees_friends_post(), 'not even asking for it by id');
select tests.reset();

select tests.act_as('00000000-0000-0000-0000-000000000004');
select ok(not tests.sees_friends_post(), 'another user does not see it');
select tests.reset();
select tests.as_anon();
select ok(not tests.sees_friends_post(), 'anon does not see it');
select tests.reset();

-- alice follows carol back: now friends
insert into public.user_connections (user_a_id, user_b_id, relationship) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'follows');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select ok(tests.sees_friends_post(), 'following back makes a friend, who then sees it');
select tests.reset();

-- bobby unfollows alice: no longer friends
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$delete from public.user_connections where user_a_id = '00000000-0000-0000-0000-000000000002' and user_b_id = '00000000-0000-0000-0000-000000000001'$$, 'bobby unfollows alice');
select ok(not tests.sees_friends_post(), 'and no longer sees her friends post');
select tests.reset();

select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$update public.posts set visibility = 'friends' where id = '10000000-0000-0000-0000-000000000001'$$, 'the author can set friends visibility');
select tests.reset();

select * from finish();
rollback;
