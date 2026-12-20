-- Notifications phases 2 and 3: likes and their grouping, follows and friends, settings, RLS
begin;
select plan(47);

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
end $f$;
create function tests.n(p_handle text, p_type text) returns int language sql as $f$
  select count(*)::int from public.notifications n join public.user_profiles u on u.id = n.recipient_id
   where u.username = p_handle and n.type = p_type and n.removed_at is null
$f$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

-- alice, bobby, carol, dave; nobody follows anybody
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

insert into public.posts (id, user_id, type, status, title, content) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'Night ferry', 'by alice');
insert into public.comments (id, post_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'carol says hi');

-- Post likes
insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
select is(tests.n('alice', 'post_like'), 1, 'a like on a post notifies its author');
insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001');
select is(tests.n('alice', 'post_like'), 1, 'liking your own post notifies nobody');
update public.notifications set created_at = now() - interval '1 minute' where type = 'post_like';
insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004');
select is(tests.n('alice', 'post_like'), 2, 'each like is its own row');

select tests.act_as('00000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.notification_feed where type = 'post_like'), 1, 'the feed groups likes on one post into one line');
select is((select actor_count from public.notification_feed where type = 'post_like'), 2, 'with how many liked it');
select is((select actor_username from public.notification_feed where type = 'post_like'), 'dave', 'and the newest liker');
select is((select post_title from public.notification_feed where type = 'post_like'), 'Night ferry', 'and the post title');
select lives_ok($$update public.notifications set read_at = now() where read_at is null$$, 'alice marks them read');
select is((select unread from public.notification_feed where type = 'post_like'), false, 'the line is read');
select tests.reset();

insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select is((select unread from public.notification_feed where type = 'post_like'), true, 'a new like makes the line unread again');
select is((select actor_count from public.notification_feed where type = 'post_like'), 3, 'and counts it');
select tests.reset();

delete from public.post_user_likes where post_id = '10000000-0000-0000-0000-000000000001' and user_id = '00000000-0000-0000-0000-000000000004';
select is(tests.n('alice', 'post_like'), 2, 'an unlike removes that one row');

-- Comment likes
insert into public.comment_user_likes (comment_id, user_id) values ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
select is(tests.n('carol', 'comment_like'), 1, 'a like on a comment notifies its author');
select is((select post_id from public.notifications where type = 'comment_like'), '10000000-0000-0000-0000-000000000001'::uuid, 'pointing at the post');
insert into public.comment_user_likes (comment_id, user_id) values ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003');
select is(tests.n('carol', 'comment_like'), 1, 'liking your own comment notifies nobody');
delete from public.comment_user_likes where comment_id = '20000000-0000-0000-0000-000000000001' and user_id = '00000000-0000-0000-0000-000000000002';
select is(tests.n('carol', 'comment_like'), 0, 'an unlike removes it');
insert into public.comment_user_likes (comment_id, user_id) values ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select lives_ok($$select public.delete_comment('20000000-0000-0000-0000-000000000001')$$, 'carol deletes her comment');
select tests.reset();
select is(tests.n('carol', 'comment_like'), 0, 'deleting a comment removes its like notifications');

-- Settings: likes off
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$insert into public.user_notification_settings (user_id, likes) values ('00000000-0000-0000-0000-000000000001', false)$$, 'alice turns likes off');
select tests.reset();
insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004');
select is(tests.n('alice', 'post_like'), 2, 'then a like doesn''t notify her, and the ones she had stay');

-- Settings: mentions off
insert into public.posts (id, user_id, type, status, content) values
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', 'text', 'posted', 'hi @carol');
select is(tests.n('carol', 'mention'), 1, 'carol is mentioned');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select lives_ok($$insert into public.user_notification_settings (user_id, mentions) values ('00000000-0000-0000-0000-000000000003', false)$$, 'carol turns mentions off');
select tests.reset();
update public.posts set content = 'hi @carol, edited' where id = '10000000-0000-0000-0000-000000000002';
select is(tests.n('carol', 'mention'), 1, 'an edit keeps the mention she already had');
insert into public.posts (id, user_id, type, status, content) values
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002', 'text', 'posted', 'again @carol');
select is(tests.n('carol', 'mention'), 1, 'a new mention doesn''t notify her');

-- Follows and friends
insert into public.user_connections (user_a_id, user_b_id, relationship) values
  ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000004', 'follows');
select is(tests.n('dave', 'follow'), 1, 'a follow notifies the followed user');
insert into public.user_connections (user_a_id, user_b_id, relationship) values
  ('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000003', 'follows');
select is(tests.n('carol', 'friend') + tests.n('dave', 'friend'), 2, 'following back makes both of them a friend notification');
select is(tests.n('carol', 'follow'), 0, 'not a follow as well');
delete from public.user_connections where user_a_id = '00000000-0000-0000-0000-000000000003' and user_b_id = '00000000-0000-0000-0000-000000000004';
select is(tests.n('dave', 'follow') + tests.n('dave', 'friend') + tests.n('carol', 'friend'), 0, 'unfollowing removes the follow and both friend notifications');

select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$insert into public.user_notification_settings (user_id, follows) values ('00000000-0000-0000-0000-000000000002', false)$$, 'bobby turns follows off');
select tests.reset();
insert into public.user_connections (user_a_id, user_b_id, relationship) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'follows');
select is(tests.n('bobby', 'follow'), 0, 'then a follow doesn''t notify him');

-- Follow-back where one side has follows off: only the other side hears about the friendship
insert into public.user_connections (user_a_id, user_b_id, relationship) values
  ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'follows');
select is(tests.n('alice', 'friend'), 1, 'a follow-back notifies the side that wants follows');
select is(tests.n('bobby', 'friend'), 0, 'not the side that turned them off');

-- Saving one switch the way the app does (an upsert) keeps the others
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$insert into public.user_notification_settings (user_id, likes) values ('00000000-0000-0000-0000-000000000002', false)
                  on conflict (user_id) do update set user_id = excluded.user_id, likes = excluded.likes$$, 'bobby saves likes off');
select is((select likes from public.user_notification_settings), false, 'likes is off');
select is((select follows from public.user_notification_settings), false, 'and follows is still off');
select tests.reset();

-- alice and dave are friends; dave mentions her in a friends post and she comments on it; then he unfollows her
insert into public.user_connections (user_a_id, user_b_id, relationship) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004', 'follows'), ('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'follows');
insert into public.posts (id, user_id, type, status, title, content, visibility) values
  ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000004', 'text', 'posted', 'Close friends', 'hi @alice', 'friends');
insert into public.comments (id, post_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'hello dave');
delete from public.user_connections where user_a_id = '00000000-0000-0000-0000-000000000004' and user_b_id = '00000000-0000-0000-0000-000000000001';
select tests.act_as('00000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.notification_feed where post_id = '10000000-0000-0000-0000-000000000004' and type = 'mention'), 1,
  'after unfriending, alice still has the mention');
select is((select post_title from public.notification_feed where post_id = '10000000-0000-0000-0000-000000000004' and type = 'mention'), null::text,
  'but the feed shows nothing of a post she can no longer read');
select lives_ok($$insert into public.user_notification_settings (user_id, likes) values ('00000000-0000-0000-0000-000000000001', true)
                  on conflict (user_id) do update set user_id = excluded.user_id, likes = excluded.likes$$, 'alice turns likes back on');
select tests.reset();
insert into public.comment_user_likes (comment_id, user_id) values ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000004');
select is(tests.n('alice', 'comment_like'), 0, 'no comment like for someone who can''t read the post');

-- Deleting a post removes its like notifications, its comments'' too
insert into public.comments (id, post_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004', 'dave was here');
insert into public.comment_user_likes (comment_id, user_id) values ('20000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001');
select is(tests.n('dave', 'comment_like'), 1, 'dave''s comment is liked');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$select public.delete_post('10000000-0000-0000-0000-000000000001')$$, 'alice deletes her post');
select tests.reset();
select is(tests.n('alice', 'post_like'), 0, 'its post like notifications are gone');
select is(tests.n('dave', 'comment_like'), 0, 'and the like on its comment');

-- RLS
select tests.act_as('00000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.user_notification_settings), 1, 'bobby sees only his own settings');
select throws_ok($$insert into public.user_notification_settings (user_id, likes) values ('00000000-0000-0000-0000-000000000004', false)$$,
  '42501', null, 'and can''t write someone else''s');
select is((select count(*)::int from public.notification_feed where recipient_id <> '00000000-0000-0000-0000-000000000002'), 0, 'the feed shows nobody else''s lines');
select tests.reset();

select tests.as_anon();
select throws_ok($$select count(*) from public.notification_feed$$, '42501', null, 'anon can''t read the feed');
select tests.reset();

select * from finish();
rollback;
