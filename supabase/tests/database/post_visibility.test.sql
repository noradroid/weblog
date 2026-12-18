-- Post visibility: public, profile, unlisted (needs the x-post-id header), private
begin;
select plan(45);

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
  perform set_config('request.headers', '', true);
end $f$;
-- The header PostgREST passes for a request about one post.
create function tests.asking_for(p_post uuid) returns void language plpgsql as $f$
begin
  perform set_config('request.headers', json_build_object('x-post-id', p_post)::text, true);
end $f$;
create function tests.seen() returns text[] language sql as $f$
  select coalesce(array_agg(content order by content), '{}') from public.posts
$f$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'a@example.com'),
  ('00000000-0000-0000-0000-000000000002', 'b@example.com');
insert into public.user_profiles (id, username) values
  ('00000000-0000-0000-0000-000000000001', 'alice'),
  ('00000000-0000-0000-0000-000000000002', 'bobby');
-- Backdated, so the daily post limit leaves room for the inserts below.
insert into public.posts (id, user_id, type, status, content, visibility, created_at, updated_at) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'pub', 'public', now() - interval '2 days', now() - interval '2 days'),
  ('10000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'prof', 'profile', now() - interval '2 days', now() - interval '2 days'),
  ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'unl #secret', 'unlisted', now() - interval '2 days', now() - interval '2 days'),
  ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'priv', 'private', now() - interval '2 days', now() - interval '2 days');
insert into public.comments (id, post_id, user_id, comment) values
  ('20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'on unlisted'),
  ('20000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'on private');

select is((select visibility from public.posts where id = '10000000-0000-0000-0000-000000000001'), 'public', 'existing and new posts default to public');
select throws_ok($$insert into public.posts (user_id, type, status, content, visibility) values ('00000000-0000-0000-0000-000000000001', 'text', 'posted', 'x', 'everyone')$$,
  '23514', null, 'unknown visibility rejected');

-- what others see
select tests.as_anon();
select is(tests.seen(), array['prof', 'pub'], 'anon sees public and profile posts only');
select tests.asking_for('10000000-0000-0000-0000-000000000003');
select is(tests.seen(), array['prof', 'pub', 'unl #secret'], 'anon sees an unlisted post when asking for it by id');
select is((select count(*)::int from public.comments), 1, 'and its comments');
select is((select count(*)::int from public.post_tags), 1, 'and its tags');
select tests.asking_for('10000000-0000-0000-0000-000000000004');
select is(tests.seen(), array['prof', 'pub'], 'asking for a private post by id shows nothing');
select is((select count(*)::int from public.comments), 0, 'nor its comments');
select tests.reset();

select tests.act_as('00000000-0000-0000-0000-000000000002');
select is(tests.seen(), array['prof', 'pub'], 'another user sees public and profile posts only');
select is((select count(*)::int from public.comments), 0, 'and no comments on hidden posts');
select is((select count(*)::int from public.post_tags), 0, 'and no tags of hidden posts');
select throws_ok($$insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000002')$$,
  '42501', null, 'cannot like a private post');
select throws_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000002', 'x')$$,
  '42501', null, 'cannot comment on a private post');
select throws_ok($$insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002')$$,
  '42501', null, 'cannot like an unlisted post without asking for it');
select tests.asking_for('10000000-0000-0000-0000-000000000003');
select lives_ok($$insert into public.post_user_likes (post_id, user_id) values ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002')$$,
  'can like an unlisted post when asking for it');
select lives_ok($$insert into public.comments (post_id, user_id, comment) values ('10000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002', 'hi')$$,
  'can comment on an unlisted post when asking for it');
select lives_ok($$insert into public.comment_user_likes (comment_id, user_id) values ('20000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002')$$,
  'can like a comment on an unlisted post when asking for it');
select tests.asking_for('10000000-0000-0000-0000-000000000001');
select is(tests.seen(), array['prof', 'pub'], 'asking for another post does not open the unlisted one');
select tests.reset();

-- the author
select tests.act_as('00000000-0000-0000-0000-000000000001');
select is(tests.seen(), array['priv', 'prof', 'pub', 'unl #secret'], 'the author sees all their posts');
select is((select count(*)::int from public.comments), 3, 'and all comments on them');
select lives_ok($$update public.posts set visibility = 'private' where id = '10000000-0000-0000-0000-000000000001'$$, 'author can change visibility');
select is((select visibility from public.posts where id = '10000000-0000-0000-0000-000000000001'), 'private', 'visibility changed');
select ok((select updated_at = created_at from public.posts where id = '10000000-0000-0000-0000-000000000001'), 'changing visibility does not mark the post edited');
select lives_ok($$update public.posts set title = null, content = 'pub', visibility = 'profile' where id = '10000000-0000-0000-0000-000000000001'$$, 'saving unchanged words with a new visibility');
select ok((select updated_at = created_at from public.posts where id = '10000000-0000-0000-0000-000000000001'), 'does not mark the post edited');
select lives_ok($$update public.posts set content = 'pub edited' where id = '10000000-0000-0000-0000-000000000001'$$, 'changing the words');
select ok((select updated_at > created_at from public.posts where id = '10000000-0000-0000-0000-000000000001'), 'marks the post edited');
select lives_ok($$update public.posts set visibility = 'private' where id = '10000000-0000-0000-0000-000000000001'$$, 'back to private');
select lives_ok($$insert into public.posts (user_id, type, status, content, visibility) values ('00000000-0000-0000-0000-000000000001', 'text', 'posted', 'new', 'unlisted')$$,
  'author can create a post with a visibility');
select lives_ok($$update public.posts set visibility = 'public' where id = '10000000-0000-0000-0000-000000000003'$$, 'author can make an unlisted post public');
select tests.reset();

select tests.act_as('00000000-0000-0000-0000-000000000002');
select is(tests.seen(), array['prof', 'unl #secret'], 'others follow the change');
select lives_ok($$update public.posts set visibility = 'public' where id = '10000000-0000-0000-0000-000000000004'$$, 'update of someone else''s post runs');
select tests.reset();
select is((select visibility from public.posts where id = '10000000-0000-0000-0000-000000000004'), 'private', 'but changes nothing');

-- media posts
select tests.as_service();
select is((public.prepare_post('00000000-0000-0000-0000-000000000002', 'photo', null, 'c',
  '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000,"width":10,"height":10}]'::jsonb, 'private') ? 'post_id'), true,
  'prepare_post takes a visibility');
select tests.reset();
select is((select visibility from public.posts where caption = 'c'), 'private', 'and stores it');

-- media and stats follow the post; pending and deleted posts stay hidden
select tests.as_service();
select public.prepare_post('00000000-0000-0000-0000-000000000001', 'photo', null, 'm-unl',
  '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000,"width":10,"height":10}]'::jsonb, 'unlisted');
select public.prepare_post('00000000-0000-0000-0000-000000000001', 'photo', null, 'm-priv',
  '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000,"width":10,"height":10}]'::jsonb, 'private');
select tests.reset();
create temp table mp as select id, caption from public.posts where caption in ('m-unl', 'm-priv');
grant select on mp to anon, authenticated;
select tests.as_anon();
select is((select count(*)::int from public.posts where caption = 'm-unl'), 0, 'a public-visibility check never shows a post still uploading');
select tests.reset();
update public.posts set status = 'posted' where id in (select id from mp);
update public.post_media set uploaded_at = now() where post_id in (select id from mp);
insert into public.post_stats (post_id) select id from mp on conflict do nothing;

select tests.as_anon();
select is((select count(*)::int from public.post_media where post_id in (select id from mp)), 0, 'anon sees no media of unlisted or private posts');
select is((select count(*)::int from public.post_stats where post_id in (select id from mp)), 0, 'nor their stats');
select tests.asking_for((select id from mp where caption = 'm-unl'));
select is((select count(*)::int from public.post_media where post_id in (select id from mp)), 1, 'asking for the unlisted post shows its media only');
select is((select count(*)::int from public.post_stats where post_id in (select id from mp)), 1, 'and its stats only');
select tests.asking_for((select id from mp where caption = 'm-priv'));
select is((select count(*)::int from public.post_media where post_id in (select id from mp)), 0, 'asking for the private post shows no media');
select tests.reset();

select tests.act_as('00000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.post_media where post_id in (select id from mp)), 2, 'the author sees media of both');
select tests.reset();

select tests.act_as('00000000-0000-0000-0000-000000000002');
select tests.asking_for('10000000-0000-0000-0000-000000000004');
select throws_ok($$insert into public.comment_user_likes (comment_id, user_id) values ('20000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000002')$$,
  '42501', null, 'cannot like a comment on a private post, even asking for it');
select tests.reset();

update public.posts set deleted_at = now() where caption = 'm-unl';
select tests.as_anon();
select tests.asking_for((select id from mp where caption = 'm-unl'));
select is((select count(*)::int from public.posts where caption = 'm-unl'), 0, 'a deleted unlisted post stays hidden when asked for');
select tests.reset();

select tests.as_service();
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000002', 'photo', null, 'bad',
  '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000,"width":10,"height":10}]'::jsonb, 'everyone')$$,
  '23514', null, 'prepare_post rejects an unknown visibility');
select tests.reset();

select * from finish();
rollback;
