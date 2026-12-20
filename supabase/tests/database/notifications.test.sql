-- Notifications: who gets what for comments, replies and mentions, undo, visibility and RLS
begin;
select plan(58);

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
-- How many notifications of this type this handle has (all of them, as the database sees it).
create function tests.n(p_handle text, p_type text, p_post uuid default null) returns int language sql as $f$
  select count(*)::int from public.notifications n join public.user_profiles u on u.id = n.recipient_id
   where u.username = p_handle and n.type = p_type and (p_post is null or n.post_id = p_post) and n.removed_at is null
$f$;
create function tests.total() returns int language sql as $f$ select count(*)::int from public.notifications $f$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

-- alice <-> bobby are friends; carol and dave follow nobody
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
  ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'follows');
-- The friendship above notifies both of them (notifications_social.test.sql covers that); start clean.
delete from public.notifications;

-- extract_mentions
select is(weblog.extract_mentions('hi @Bobby. and @carol, @bobby again'), array['bobby', 'carol'], 'mentions: lowercased, trailing dot dropped, no repeats, in order');
select is(weblog.extract_mentions('mail me at a@bobby.com or @@bobby'), '{}'::text[], 'mentions: not in an email address or after another @');
select is(weblog.extract_mentions('see https://x.com/@bobby and www.y.com/u?@carol'), '{}'::text[], 'mentions: not inside a web address');
select is(weblog.extract_mentions('(@bobby) @ab x@carol @dave_'), array['bobby', 'dave_'], 'mentions: after a bracket yes; too short or after a letter no');

-- A public text post mentioning bobby, carol, herself and nobody
insert into public.posts (id, user_id, type, status, content) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'with @bobby and @carol, by @alice for @nobody1');
select is(tests.n('bobby', 'mention'), 1, 'a post mention notifies bobby');
select is(tests.n('carol', 'mention'), 1, 'and carol');
select is(tests.n('alice', 'mention'), 0, 'not the author mentioning herself');
select is(tests.total(), 2, 'and an unknown handle notifies nobody');

-- carol comments on alice's post, mentioning alice and dave
insert into public.comments (id, post_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'nice @alice, @dave look');
select is(tests.n('alice', 'comment'), 1, 'a top-level comment notifies the post author');
select is(tests.n('alice', 'mention'), 0, 'once: comment beats mention');
select is(tests.n('dave', 'mention'), 1, 'a comment mention notifies dave');

-- bobby replies to carol, mentioning carol and alice
insert into public.comments (id, post_id, parent_comment_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
   '00000000-0000-0000-0000-000000000002', '@carol agreed, and @alice too');
select is(tests.n('carol', 'reply'), 1, 'a reply notifies the parent comment''s author');
select is((select count(*)::int from public.notifications where comment_id = '20000000-0000-0000-0000-000000000002'
            and recipient_id = '00000000-0000-0000-0000-000000000003'), 1, 'once: reply beats mention');
select is(tests.n('alice', 'comment'), 1, 'a reply does not notify the post author as a comment');
select is(tests.n('alice', 'mention'), 1, 'but naming her in it does');

-- carol replies in her own thread to herself: nothing for carol
insert into public.comments (id, post_id, parent_comment_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
   '00000000-0000-0000-0000-000000000003', 'replying to myself @carol');
select is(tests.n('carol', 'reply') + tests.n('carol', 'mention'), 2, 'replying to or mentioning yourself notifies nobody');

-- alice comments on her own post
insert into public.comments (id, post_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'thanks all');
select is(tests.n('alice', 'comment'), 1, 'commenting on your own post notifies nobody');

-- Edits to carol's comment
update public.comments set comment = 'nice @alice, @dave look, @bobby too' where id = '20000000-0000-0000-0000-000000000001';
select is(tests.n('bobby', 'mention'), 2, 'an edit that adds a handle notifies them');
update public.comments set comment = 'nice @alice, @dave look, @bobby too!' where id = '20000000-0000-0000-0000-000000000001';
select is(tests.n('bobby', 'mention'), 2, 'editing again does not notify them twice');
update public.comments set comment = 'nice @alice, look, @bobby too!' where id = '20000000-0000-0000-0000-000000000001';
select is(tests.n('dave', 'mention'), 0, 'an edit that removes a handle removes their mention');
select is(tests.n('alice', 'comment'), 1, 'and leaves the post author''s comment notification');
update public.notifications set read_at = now() where type = 'mention' and recipient_id = '00000000-0000-0000-0000-000000000004';
update public.comments set comment = 'nice @alice, @dave look, @bobby too!' where id = '20000000-0000-0000-0000-000000000001';
select is(tests.n('dave', 'mention'), 1, 'putting a removed handle back shows the mention again');
select is((select count(*)::int from public.notifications where type = 'mention' and recipient_id = '00000000-0000-0000-0000-000000000004'), 1, 'the same row, not a new one');
select ok((select read_at is not null from public.notifications where type = 'mention' and recipient_id = '00000000-0000-0000-0000-000000000004'), 'still read, so nobody is pinged again');

-- carol deletes her comment
select tests.act_as('00000000-0000-0000-0000-000000000003');
select lives_ok($$select public.delete_comment('20000000-0000-0000-0000-000000000001')$$, 'carol deletes her comment');
select tests.reset();
select is((select count(*)::int from public.notifications where comment_id = '20000000-0000-0000-0000-000000000001'), 0,
  'deleting a comment removes its notifications');
select is(tests.n('carol', 'reply'), 1, 'replies to it keep theirs');

-- Friends post: only friends hear about mentions
insert into public.posts (id, user_id, type, status, content, visibility) values
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'close @bobby @carol', 'friends');
select is(tests.n('bobby', 'mention', '10000000-0000-0000-0000-000000000002'), 1, 'a friends post mention notifies a friend');
select is(tests.n('carol', 'mention', '10000000-0000-0000-0000-000000000002'), 0, 'not someone who can''t read it');

-- Private post, then made public, then friends only
insert into public.posts (id, user_id, type, status, content, visibility) values
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'secret @bobby @carol', 'private');
select is((select count(*)::int from public.notifications where post_id = '10000000-0000-0000-0000-000000000003'), 0,
  'a private post notifies nobody');
update public.posts set visibility = 'public' where id = '10000000-0000-0000-0000-000000000003';
select is((select count(*)::int from public.notifications where post_id = '10000000-0000-0000-0000-000000000003'), 2,
  'making it public notifies the people it names');
insert into public.comments (id, post_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000004', 'hey @carol');
update public.posts set visibility = 'friends' where id = '10000000-0000-0000-0000-000000000003';
select is(tests.n('carol', 'mention', '10000000-0000-0000-0000-000000000003'), 0,
  'narrowing it to friends removes the notifications of people who can no longer read it');
select is(tests.n('bobby', 'mention', '10000000-0000-0000-0000-000000000003'), 1, 'and keeps the friend''s');
select is(tests.n('alice', 'comment', '10000000-0000-0000-0000-000000000003'), 1, 'and the author''s');

-- Media post: mentions fire when it is posted, not while it uploads
insert into public.posts (id, user_id, type, status, caption) values
  ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'photo', 'pending_upload', 'look @carol');
select is(tests.n('carol', 'mention', '10000000-0000-0000-0000-000000000004'), 0, 'a pending post notifies nobody');
update public.posts set status = 'posted' where id = '10000000-0000-0000-0000-000000000004';
select is(tests.n('carol', 'mention', '10000000-0000-0000-0000-000000000004'), 1, 'it notifies once posted');
update public.posts set title = 'new title' where id = '10000000-0000-0000-0000-000000000004';
select is(tests.n('carol', 'mention', '10000000-0000-0000-0000-000000000004'), 1, 'an edit that keeps the handle does not notify again');
update public.posts set caption = 'look' where id = '10000000-0000-0000-0000-000000000004';
select is(tests.n('carol', 'mention', '10000000-0000-0000-0000-000000000004'), 0, 'an edit that removes it removes the mention');

-- Deleting a post removes every notification about it and its comments
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$select public.delete_post('10000000-0000-0000-0000-000000000001')$$, 'alice deletes her post');
select tests.reset();
select is((select count(*)::int from public.notifications where post_id = '10000000-0000-0000-0000-000000000001'), 0,
  'deleting a post removes its notifications, its comments'' too');

-- At most 10 mentions per text
insert into auth.users (id, email)
  select ('30000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'm' || i || '@example.com' from generate_series(1, 12) i;
insert into public.user_profiles (id, username)
  select ('30000000-0000-0000-0000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'many' || lpad(i::text, 2, '0') from generate_series(1, 12) i;
insert into public.posts (id, user_id, type, status, content) values
  ('10000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000004', 'text', 'posted',
   (select string_agg('@many' || lpad(i::text, 2, '0'), ' ') from generate_series(1, 12) i));
select is((select count(*)::int from public.notifications where post_id = '10000000-0000-0000-0000-000000000005'), 10,
  'a text notifies at most 10 people');
select is((select count(*)::int from public.notifications n join public.user_profiles u on u.id = n.recipient_id
            where n.post_id = '10000000-0000-0000-0000-000000000005' and u.username in ('many11', 'many12')), 0, 'the first 10 named');

-- RLS
select tests.as_anon();
select throws_ok($$select count(*) from public.notifications$$, '42501', null, 'anon can''t read notifications');
select tests.reset();

select tests.act_as('00000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.notifications), (select tests.n('bobby', 'mention') + tests.n('bobby', 'reply') + tests.n('bobby', 'comment')),
  'bobby sees only his own');
select ok((select bool_and(recipient_id = '00000000-0000-0000-0000-000000000002') from public.notifications), 'all of them his');
select throws_ok($$insert into public.notifications (recipient_id, actor_id, type) values ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003', 'mention')$$,
  '42501', null, 'he can''t insert one');
select throws_ok($$delete from public.notifications$$, '42501', null, 'or delete');
select throws_ok($$update public.notifications set type = 'reply'$$, '42501', null, 'or change the type');
select throws_ok($$update public.notifications set recipient_id = '00000000-0000-0000-0000-000000000003'$$, '42501', null, 'or the recipient');
select throws_ok($$update public.notifications set actor_id = '00000000-0000-0000-0000-000000000003'$$, '42501', null, 'or who it is from');
select lives_ok($$update public.notifications set read_at = now() where read_at is null$$, 'he can mark his own read');
select is((select count(*)::int from public.notifications where read_at is null), 0, 'and they are read');
select tests.reset();
select ok((select count(*) from public.notifications where read_at is null and recipient_id <> '00000000-0000-0000-0000-000000000002') > 0,
  'marking his read left other people''s unread');

select tests.act_as('00000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.notifications where recipient_id = '00000000-0000-0000-0000-000000000002'), 0, 'carol can''t see bobby''s');
select tests.reset();

-- The self check holds even for the database owner
select throws_ok($$insert into public.notifications (recipient_id, actor_id, type) values ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', 'mention')$$,
  '23514', null, 'nobody can be notified about their own action');

-- Retention
update public.notifications set created_at = now() - interval '91 days'
 where id = (select id from public.notifications order by created_at limit 1);
select tests.as_service();
select is(public.cleanup_notifications(), 1, 'cleanup removes notifications older than 90 days');
select tests.reset();
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok($$select public.cleanup_notifications()$$, '42501', null, 'only the service role can run cleanup');
select tests.reset();
select tests.as_anon();
select throws_ok($$select public.cleanup_notifications()$$, '42501', null, 'not anon either');
select tests.reset();

select * from finish();
rollback;
