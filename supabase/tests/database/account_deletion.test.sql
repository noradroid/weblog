-- Account deletion: hidden at once, restored on return, gone for good after 30 days
begin;
select plan(72);
select set_config('weblog.daily_post_limit', '20', true);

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

-- alice deletes her account; bobby is her friend; carol only reads
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'a@example.com'),
  ('00000000-0000-0000-0000-000000000002', 'b@example.com'),
  ('00000000-0000-0000-0000-000000000003', 'c@example.com');
insert into public.user_profiles (id, username) values
  ('00000000-0000-0000-0000-000000000001', 'alice'),
  ('00000000-0000-0000-0000-000000000002', 'bobby'),
  ('00000000-0000-0000-0000-000000000003', 'carol');
insert into public.user_blog_settings (user_id, blog_name) values ('00000000-0000-0000-0000-000000000001', 'Alice Blog');
insert into public.user_notification_settings (user_id, likes) values ('00000000-0000-0000-0000-000000000001', true);
insert into public.user_tag_subscriptions (user_id, tag) values ('00000000-0000-0000-0000-000000000001', 'cats');
insert into public.user_connections (user_a_id, user_b_id, relationship) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'follows'),
  ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'follows');

insert into public.posts (id, user_id, type, status, title, content, visibility) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'pub',  'by alice #cats', 'public'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'fri',  'by alice', 'friends'),
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'link', 'by alice', 'unlisted'),
  ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'photo', 'posted', 'pic', null, 'private'),
  ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000002', 'text', 'posted', 'bob',  'by bobby', 'public');
insert into public.post_media (post_id, kind, object_key, preview_key, mime_type, size_bytes, sequence, uploaded_at) values
  ('10000000-0000-0000-0000-000000000001', 'image', 'u/a/1.jpg', 'u/a/1_preview.webp', 'image/jpeg', 10, 1, now());
insert into public.post_media (post_id, kind, object_key, preview_key, mime_type, size_bytes, sequence, uploaded_at, deleted_at, purged_at) values
  ('10000000-0000-0000-0000-000000000004', 'image', 'u/a/2.jpg', 'u/a/2_preview.webp', 'image/jpeg', 10, 1, now(), now(), now());

-- On bobby's post: c1 alice (bobby replied), c3 alice alone, c4 alice <- c5 alice, c6 carol.
-- On alice's: c7 bobby <- c8 alice.
insert into public.comments (id, post_id, parent_comment_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000009', null, '00000000-0000-0000-0000-000000000001', 'c1'),
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000009', null, '00000000-0000-0000-0000-000000000001', 'c3'),
  ('20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000009', null, '00000000-0000-0000-0000-000000000001', 'c4'),
  ('20000000-0000-0000-0000-000000000006', '10000000-0000-0000-0000-000000000009', null, '00000000-0000-0000-0000-000000000003', 'c6'),
  ('20000000-0000-0000-0000-000000000007', '10000000-0000-0000-0000-000000000001', null, '00000000-0000-0000-0000-000000000002', 'c7');
insert into public.comments (id, post_id, parent_comment_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000009', '20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'c2'),
  ('20000000-0000-0000-0000-000000000005', '10000000-0000-0000-0000-000000000009', '20000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'c5'),
  ('20000000-0000-0000-0000-000000000008', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-000000000001', 'c8');
insert into public.post_user_likes (post_id, user_id) values
  ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000003'),
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
insert into public.comment_user_likes (comment_id, user_id) values
  ('20000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000001'),
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');

select is((select comment_count from public.post_stats where post_id = '10000000-0000-0000-0000-000000000009'), 6, 'six comments to start with');

-- Files: one of alice's, one of bobby's, one hidden with no owner left
insert into storage.objects (bucket_id, name) values
  ('media',        'u/00000000-0000-0000-0000-000000000001/p/1.jpg'),
  ('media',        'u/00000000-0000-0000-0000-000000000002/p/3.jpg'),
  ('media_hidden', 'u/00000000-0000-0000-0000-000000000099/p/4.jpg');
select is((select public from storage.buckets where id = 'media_hidden'), false, 'the hidden bucket is private');
select is((select string_agg(action, ',') from public.list_misplaced_media()), 'remove', 'only the ownerless hidden file is out of place');

-- Who may do what
select tests.act_as('00000000-0000-0000-0000-000000000001');
select throws_ok($$select * from public.list_misplaced_media()$$, '42501', null, 'clients cannot list files');
select is((select count(*)::int from storage.objects), 0, 'or read the hidden bucket');
select tests.as_anon();
select throws_ok($$select public.request_account_deletion()$$, '42501', null, 'anon cannot request a deletion');
select throws_ok($$select public.restore_account()$$, '42501', null, 'anon cannot restore');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select throws_ok($$select public.delete_account('00000000-0000-0000-0000-000000000001')$$, '42501', null, 'clients cannot run the job');
select throws_ok($$select * from public.list_accounts_to_delete()$$, '42501', null, 'or list who is due');
select throws_ok($$update public.user_profiles set deletion_requested_at = now() where id = '00000000-0000-0000-0000-000000000001'$$,
  '42501', null, 'or write the column directly');
select is(public.restore_account(), false, 'nothing to restore on an active account');

-- Bobby has activity from alice before
select tests.act_as('00000000-0000-0000-0000-000000000002');
select ok((select count(*) from public.notifications where actor_id = '00000000-0000-0000-0000-000000000001') > 0, 'bobby has activity from alice');
select is((select count(*)::int from public.posts where user_id = '00000000-0000-0000-0000-000000000001'), 2, 'bobby reads her public and friends posts');

-- Request
select tests.act_as('00000000-0000-0000-0000-000000000001');
select is(public.request_account_deletion(), now() + interval '30 days', 'alice deletes her account; it says when');
select tests.reset();
update public.user_profiles set deletion_requested_at = now() - interval '5 days' where username = 'alice';
select tests.act_as('00000000-0000-0000-0000-000000000001');
select is(public.request_account_deletion(), now() + interval '25 days', 'asking again keeps the first date');
select ok((select deletion_requested_at is not null from public.user_profiles where username = 'alice'), 'alice can read her own pending profile');
select throws_ok($$insert into public.posts (user_id, type, status, content) values ('00000000-0000-0000-0000-000000000001', 'text', 'posted', 'x')$$,
  '42501', null, 'a leftover session cannot post');
select throws_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000001', 'x')$$,
  '42501', null, 'or comment');
select throws_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'follows')$$,
  '42501', null, 'or follow');

-- Hidden from a friend
select tests.act_as('00000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.user_profiles where username = 'alice'), 0, 'profile hidden');
select is((select count(*)::int from public.user_blog_settings), 0, 'blog settings hidden');
select is((select count(*)::int from public.posts where user_id = '00000000-0000-0000-0000-000000000001'), 0, 'posts hidden, friends posts too');
select is((select count(*)::int from public.post_media), 0, 'media hidden');
select is((select count(*)::int from public.post_tags), 0, 'tags hidden');
select is((select count(*)::int from public.post_stats), 1, 'stats hidden');
select is((select count(*)::int from public.comments where user_id = '00000000-0000-0000-0000-000000000001'), 0, 'her comments hidden');
select is((select count(*)::int from public.comments), 2, 'other people''s comments stay');
select is((select comment_count from public.post_stats where post_id = '10000000-0000-0000-0000-000000000009'), 2, 'the comment count leaves hers out');
select is((select count(*)::int from public.notifications where actor_id = '00000000-0000-0000-0000-000000000001'), 0, 'activity from her hidden');
select is((select count(*)::int from public.notification_feed where actor_username is null), 0, 'no line without a name');
select lives_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000002', 'still works')$$,
  'others can still comment');
select throws_ok($$update public.user_profiles set username = 'alice' where username = 'bobby'$$, '23505', null, 'her handle stays taken');
select set_config('request.headers', '{"x-post-id":"10000000-0000-0000-0000-000000000003"}', true);
select is((select count(*)::int from public.posts where id = '10000000-0000-0000-0000-000000000003'), 0, 'an unlisted link stops working');
select tests.as_anon();
select is((select count(*)::int from public.posts where user_id = '00000000-0000-0000-0000-000000000001'), 0, 'hidden from guests');
select is((select count(*)::int from public.user_profiles where username = 'alice'), 0, 'profile hidden from guests');

select is(public.username_taken('alice'), true, 'her handle shows as taken while she is hidden');
select is(public.username_taken('nobody'), false, 'a free handle does not');

-- Not due yet
select tests.reset();
select is((select array_agg(name || ' ' || action) from public.list_misplaced_media('00000000-0000-0000-0000-000000000001')),
  array['u/00000000-0000-0000-0000-000000000001/p/1.jpg hide'], 'her public file is to be hidden');
select is((select count(*)::int from public.list_misplaced_media('00000000-0000-0000-0000-000000000002')), 0, 'bobby''s are left alone');
update storage.objects set bucket_id = 'media_hidden' where name like 'u/00000000-0000-0000-0000-000000000001/%';
select is((select count(*)::int from public.list_misplaced_media('00000000-0000-0000-0000-000000000001')), 0, 'once hidden it is in place');
select is((select count(*)::int from public.list_accounts_to_delete()), 0, 'not due after 5 days');
select is(public.delete_account('00000000-0000-0000-0000-000000000001'), null, 'the job refuses an account that is not due');
select is(public.delete_account('00000000-0000-0000-0000-000000000002'), null, 'or one that never asked');
select is((select count(*)::int from public.posts where deleted_at is null), 5, 'nothing was deleted');

-- Restore
select tests.act_as('00000000-0000-0000-0000-000000000001');
select is(public.restore_account(), true, 'alice comes back');
select tests.reset();
select is((select array_agg(action) from public.list_misplaced_media('00000000-0000-0000-0000-000000000001')), array['show'], 'and her file is to be shown again');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.posts where user_id = '00000000-0000-0000-0000-000000000001' and visibility in ('public', 'friends')), 2, 'a friend sees both posts again');
select is((select blog_name from public.user_blog_settings), 'Alice Blog', 'blog settings are back');
select is((select comment_count from public.post_stats where post_id = '10000000-0000-0000-0000-000000000009'), 7, 'her comments count again');
select ok((select count(*) from public.notifications where actor_id = '00000000-0000-0000-0000-000000000001') > 0, 'her activity is back');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select set_config('request.headers', '', true);
select is((select string_agg(title, ',') from public.posts where user_id = '00000000-0000-0000-0000-000000000001'), 'pub', 'a stranger sees only the public post: visibility rules apply');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000001', 'back')$$,
  'and can write again');
select tests.reset();
select is((select count(*)::int from public.list_accounts_to_delete()), 0, 'the job no longer has her');

-- Gone for good
update public.user_profiles set deletion_requested_at = now() - interval '29 days 23 hours' where username = 'alice';
select is((select count(*)::int from public.list_accounts_to_delete()), 0, 'not due an hour early');
update public.user_profiles set deletion_requested_at = now() - interval '30 days' where username = 'alice';
select is((select array_agg(user_id) from public.list_accounts_to_delete()), array['00000000-0000-0000-0000-000000000001'::uuid], 'due at 30 days');
select set_config('weblog.account_deletion_days', '60', true);
select is((select count(*)::int from public.list_accounts_to_delete()), 0, 'the period is a setting');
select set_config('weblog.account_deletion_days', '', true);
set local role service_role;
select is(public.delete_account('00000000-0000-0000-0000-000000000001'),
  '[{"object_key": "u/a/1.jpg", "preview_key": "u/a/1_preview.webp"}]'::jsonb, 'the job returns the files still in the bucket');
select tests.reset();
select is((select count(*)::int from auth.users where id = '00000000-0000-0000-0000-000000000001'), 0, 'the sign-in is gone');
select is((select count(*)::int from public.user_profiles where username = 'alice'), 0, 'and the profile');
select is((select count(*)::int from public.posts), 1, 'and her posts');
select is((select count(*)::int from public.post_media), 0, 'and their media rows');
select is((select string_agg(comment, ',' order by comment) from public.comments), ',c2,c6,still works', 'and her comments; one with a reply is left blank');
select is((select user_id from public.comments where id = '20000000-0000-0000-0000-000000000001'), null, 'the blank one has no author');
select is((select comment_count from public.post_stats where post_id = '10000000-0000-0000-0000-000000000009'), 3, 'comment count is right');
select is((select like_count from public.post_stats where post_id = '10000000-0000-0000-0000-000000000009'), 1, 'like count is right');
select is((select like_count from public.comments where id = '20000000-0000-0000-0000-000000000006'), 0, 'comment like count is right');
select is((select count(*)::int from public.user_connections) + (select count(*)::int from public.user_tag_subscriptions)
  + (select count(*)::int from public.user_blog_settings) + (select count(*)::int from public.user_notification_settings), 0, 'follows, subscriptions and settings are gone');
select is(public.delete_account('00000000-0000-0000-0000-000000000001'), null, 'running it again does nothing');
select is(public.username_taken('alice'), false, 'and her handle is free');
select tests.as_anon();
select is((select count(*)::int from public.comments where id = '20000000-0000-0000-0000-000000000001'), 1, 'the blank comment is still readable, so its reply keeps its place');
select tests.reset();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000011', 'a@example.com');
select tests.act_as('00000000-0000-0000-0000-000000000011');
select lives_ok($$insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000011', 'alice')$$,
  'the same email can start afresh, and the handle is free');
select is((select count(*)::int from public.posts where user_id = '00000000-0000-0000-0000-000000000011'), 0, 'with nothing in it');
select tests.reset();

select * from finish();
rollback;
