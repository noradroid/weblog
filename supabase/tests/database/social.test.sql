-- Likes, comments, counters, connections
begin;
select plan(58);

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
insert into public.posts (id, user_id, type, status, content) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'P'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'Q');
insert into public.posts (id, user_id, type, status, caption) values
  ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000001', 'photo', 'pending_upload', 'pending');

insert into public.comments (id, post_id, parent_comment_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', null, '00000000-0000-0000-0000-000000000002', 'nice'),
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'reply'),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000002', null, '00000000-0000-0000-0000-000000000003', 'on Q');

insert into public.posts (id, user_id, type, status, content, deleted_at) values
  ('10000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'D', now());

-- post likes
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002')$$, 'user can like a post');
select throws_ok($$insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002')$$,
  '23505', null, 'double like rejected');
select throws_ok($$insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003')$$,
  '42501', null, 'cannot like as someone else');
select throws_ok($$insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000002')$$,
  '42501', null, 'cannot like a pending post');
select throws_ok($$insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000002')$$,
  '42501', null, 'cannot like a deleted post');
select throws_ok($$insert into public.post_user_likes (post_id, user_id, created_at) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', now() - interval '1 year')$$,
  '42501', null, 'clients cannot set created_at on likes');
select throws_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000002', 'x')$$,
  '42501', null, 'cannot comment on a deleted post');
select is((select like_count from public.post_stats where post_id = '10000000-0000-0000-0000-000000000001'), 1, 'like_count incremented');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select lives_ok($$insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003')$$, 'second user likes');
select is((select count(*)::int from public.post_user_likes), 1, 'users only see their own likes');
select is((select like_count from public.post_stats where post_id = '10000000-0000-0000-0000-000000000001'), 2, 'like_count is visible to everyone');
select lives_ok($$delete from public.post_user_likes where post_id = '10000000-0000-0000-0000-000000000001'$$, 'unlike works');
select tests.reset();
select is((select like_count from public.post_stats where post_id = '10000000-0000-0000-0000-000000000001'), 1, 'only the caller''s like was removed and the count follows');
select tests.as_anon();
select throws_ok($$insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003')$$,
  '42501', null, 'anon cannot like');

-- comments
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'from the client')$$, 'user can comment');
select throws_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000002', 'x')$$,
  '42501', null, 'cannot comment on a pending post');
select throws_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'x')$$,
  '42501', null, 'cannot comment as someone else');
select throws_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', '')$$,
  '23514', null, 'empty comment rejected');
select throws_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', repeat('x', 2001))$$,
  '23514', null, 'comment over 2000 characters rejected');
select lives_ok($$insert into public.comments (post_id, parent_comment_id, user_id, comment) values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'client reply')$$, 'user can reply');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select throws_ok($$insert into public.comments (post_id, parent_comment_id, user_id, comment) values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000003', 'wrong parent')$$,
  '42501', null, 'reply parent must be on the same post');
select tests.reset();
select throws_ok($$insert into public.comments (post_id, parent_comment_id, user_id, comment) values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000003', 'wrong parent')$$,
  '23503', null, 'composite foreign key also enforces same-post parents');
select is((select comment_count from public.post_stats where post_id = '10000000-0000-0000-0000-000000000001'), 4, 'comment_count counts comments and replies');

-- editing and deleting comments
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$update public.comments set comment = 'really nice' where id = '20000000-0000-0000-0000-000000000001'$$, 'author can edit a comment');
select throws_ok($$update public.comments set like_count = 99 where id = '20000000-0000-0000-0000-000000000001'$$, '42501', null, 'clients cannot set like_count');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select lives_ok($$update public.comments set comment = 'hijack' where id = '20000000-0000-0000-0000-000000000001'$$, 'update by another user runs without error');
select tests.reset();
select is((select comment from public.comments where id = '20000000-0000-0000-0000-000000000001'), 'really nice', 'others cannot edit a comment');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select throws_ok($$select public.delete_comment('20000000-0000-0000-0000-000000000001')$$, 'PT404', 'comment not found', 'others cannot delete a comment');

-- comment likes
select lives_ok($$insert into public.comment_user_likes (comment_id, user_id) values ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003')$$, 'user can like a comment');
select is((select like_count from public.comments where id = '20000000-0000-0000-0000-000000000001'), 1, 'comment like_count incremented');
select lives_ok($$delete from public.comment_user_likes where comment_id = '20000000-0000-0000-0000-000000000001'$$, 'unlike a comment');
select is((select like_count from public.comments where id = '20000000-0000-0000-0000-000000000001'), 0, 'comment like_count decremented');

select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$select public.delete_comment('20000000-0000-0000-0000-000000000001')$$, 'author can delete a comment');
select tests.as_anon();
select is((select count(*)::int from public.comments where post_id = '10000000-0000-0000-0000-000000000001'), 4, 'deleted comment stays in the thread');
select is((select comment from public.comments where id = '20000000-0000-0000-0000-000000000001'), '', 'deleted comment text is blanked');
select ok((select deleted_at is not null from public.comments where id = '20000000-0000-0000-0000-000000000001'), 'deleted comment is marked deleted');
select is((select parent_comment_id from public.comments where id = '20000000-0000-0000-0000-000000000002'), '20000000-0000-0000-0000-000000000001'::uuid, 'replies stay attached to the deleted parent');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$update public.comments set comment = 'back from the dead' where id = '20000000-0000-0000-0000-000000000001'$$, 'update of a deleted comment runs without error');
select tests.reset();
select is((select comment from public.comments where id = '20000000-0000-0000-0000-000000000001'), '', 'a deleted comment cannot be edited');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select throws_ok($$insert into public.comments (post_id, parent_comment_id, user_id, comment) values ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'late reply')$$, '42501', null, 'cannot reply to a deleted comment');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok($$select public.delete_comment('20000000-0000-0000-0000-000000000001')$$, 'PT404', 'comment not found', 'deleting twice is rejected');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select throws_ok($$insert into public.comment_user_likes (comment_id, user_id) values ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003')$$, '42501', null, 'cannot like a deleted comment');
select tests.as_anon();
select throws_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'x')$$, '42501', null, 'anon cannot comment');
select tests.reset();
select is((select comment_count from public.post_stats where post_id = '10000000-0000-0000-0000-000000000001'), 3, 'comment_count drops when a comment is deleted');

-- connections
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'follows')$$, 'user can follow');
select lives_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'blocks')$$, 'other relationship strings are accepted');
select throws_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'follows')$$, '23514', null, 'cannot follow yourself');
select throws_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship, created_at) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'follows', now() - interval '1 year')$$, '42501', null, 'clients cannot set created_at on connections');
select throws_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'follows')$$, '23505', null, 'duplicate follow rejected');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'follows')$$, '42501', null, 'cannot create a connection as someone else');
select is((select count(*)::int from public.user_connections), 1, 'others see follows but not private relationships');
select lives_ok($$delete from public.user_connections$$, 'delete by another user runs without error');
select tests.reset();
select is((select count(*)::int from public.user_connections), 2, 'others cannot remove a connection');
select tests.as_anon();
select is((select count(*)::int from public.user_connections), 1, 'anon sees follows');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.user_connections), 2, 'owner sees all own connections');
select lives_ok($$delete from public.user_connections where relationship = 'follows'$$, 'unfollow works');
select is((select count(*)::int from public.user_connections), 1, 'unfollow removes the row');
select tests.reset();
select ok((select bool_and(created_at > now() - interval '1 hour') from public.user_connections), 'connections record created_at');
select tests.reset();

select * from finish();
rollback;
