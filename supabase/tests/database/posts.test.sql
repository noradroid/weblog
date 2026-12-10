-- Posts, media, visibility, upload lifecycle functions
begin;
select plan(119);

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
  ('00000000-0000-0000-0000-000000000003', 'nobody@example.com');
insert into public.user_profiles (id, username) values
  ('00000000-0000-0000-0000-000000000001', 'alice'),
  ('00000000-0000-0000-0000-000000000002', 'bobby');

-- direct client inserts: text posts only
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$insert into public.posts (user_id, type, status, title, content) values ('00000000-0000-0000-0000-000000000001', 'text', 'posted', 'hello', 'first words')$$,
  'author can insert a text post');
select throws_ok($$insert into public.posts (user_id, type, status, content) values ('00000000-0000-0000-0000-000000000001', 'photo', 'posted', 'x')$$,
  '42501', null, 'client cannot insert a photo post directly');
select throws_ok($$insert into public.posts (user_id, type, status, content) values ('00000000-0000-0000-0000-000000000001', 'text', 'pending_upload', 'x')$$,
  '42501', null, 'client cannot insert a pending text post');
select throws_ok($$insert into public.posts (user_id, type, status, content) values ('00000000-0000-0000-0000-000000000002', 'text', 'posted', 'x')$$,
  '42501', null, 'client cannot post as someone else');
select throws_ok($$insert into public.posts (user_id, type, status, content, caption) values ('00000000-0000-0000-0000-000000000001', 'text', 'posted', 'x', 'c')$$,
  '42501', null, 'client cannot set caption on insert');
select tests.reset();
select is((select count(*)::int from public.post_stats), 1, 'post_stats row created with the post');

-- editing
update public.posts set updated_at = now() - interval '1 day';
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$update public.posts set content = 'edited' where title = 'hello'$$, 'author can edit content');
select tests.reset();
select ok((select updated_at > now() - interval '1 hour' from public.posts where title = 'hello'), 'editing content bumps updated_at');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$update public.posts set content = 'hijack' where title = 'hello'$$, 'update by another user runs without error');
select tests.reset();
select is((select content from public.posts where title = 'hello'), 'edited', 'other user cannot edit the post');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select throws_ok($$update public.posts set type = 'photo' where title = 'hello'$$, '42501', null, 'type is not editable');
select throws_ok($$update public.posts set status = 'pending_upload' where title = 'hello'$$, '42501', null, 'status is not editable by clients');
select throws_ok($$delete from public.posts where title = 'hello'$$, '42501', null, 'clients cannot hard delete posts');

-- prepare_post is service-role only
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'photo', 't', 'c', '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000,"width":10,"height":10}]'::jsonb)$$,
  '42501', null, 'authenticated cannot call prepare_post');
select tests.as_anon();
select throws_ok($$select public.finalize_post('00000000-0000-0000-0000-000000000001', gen_random_uuid())$$,
  '42501', null, 'anon cannot call finalize_post');
select throws_ok($$select public.confirm_media('00000000-0000-0000-0000-000000000001', gen_random_uuid())$$,
  '42501', null, 'anon cannot call confirm_media');

-- prepare_post validation
select tests.as_service();
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'audio', 't', 'c', '[]'::jsonb)$$,
  '22023', 'invalid post type: audio', 'unknown type rejected');
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000003', 'photo', 't', 'c', '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000}]'::jsonb)$$,
  '42501', 'user has no profile', 'user without profile rejected');
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'photo', 't', 'c', '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000},{"kind":"image","mime_type":"image/jpeg","size_bytes":1000}]'::jsonb)$$,
  '22023', null, 'photo post with 2 items rejected');
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'carousel', 't', 'c', '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000}]'::jsonb)$$,
  '22023', null, 'carousel with 1 item rejected');
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'carousel', 't', 'c',
  (select jsonb_agg('{"kind":"image","mime_type":"image/jpeg","size_bytes":1000}'::jsonb) from generate_series(1, 11)))$$,
  '22023', null, 'carousel with 11 items rejected');
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'photo', 't', 'c', '[{"kind":"video","mime_type":"video/mp4","size_bytes":1000}]'::jsonb)$$,
  '22023', 'photo post needs an image', 'photo post with a video rejected');
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'photo', 't', 'c', '[{"kind":"image","mime_type":"image/jpeg","size_bytes":10485761}]'::jsonb)$$,
  '22023', null, 'image over 10 MiB rejected');
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'video', 't', 'c', '[{"kind":"video","mime_type":"video/mp4","size_bytes":52428801}]'::jsonb)$$,
  '22023', null, 'video over 50 MiB rejected');
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'photo', 't', 'c', '[{"kind":"image","mime_type":"image/svg+xml","size_bytes":1000}]'::jsonb)$$,
  '22023', 'unsupported mime type: image/svg+xml', 'unsupported mime type rejected');
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'photo', 't', 'c', '[{"kind":"image","mime_type":"video/mp4","size_bytes":1000}]'::jsonb)$$,
  '22023', null, 'mime type must match kind');
select tests.reset();
select is((select count(*)::int from public.posts where type <> 'text'), 0, 'failed validation leaves no rows behind');

-- happy path: carousel of image + video
select tests.as_service();
select lives_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'carousel', 'trip', 'two things',
  '[{"kind":"image","mime_type":"image/jpeg","size_bytes":2000,"width":800,"height":600,"file_name":"a.jpg","file_hash":"h1"},
    {"kind":"video","mime_type":"video/mp4","size_bytes":5000,"width":1280,"height":720,"duration_seconds":12.5}]'::jsonb)$$,
  'carousel prepared');
select tests.reset();
select is((select status from public.posts where type = 'carousel'), 'pending_upload', 'prepared post is pending_upload');
select is((select count(*)::int from public.post_media), 2, 'two media rows created');
select is((select string_agg(sequence::text, ',' order by sequence) from public.post_media), '1,2', 'sequence follows array order');
select ok((select bool_and(uploaded_at is null) from public.post_media), 'media is not uploaded yet');
select ok((select bool_and(object_key like 'u/00000000-0000-0000-0000-000000000001/' || post_id || '/' || id || '.%'
                       and preview_key = 'u/00000000-0000-0000-0000-000000000001/' || post_id || '/' || id || '_preview.webp')
            from public.post_media), 'keys are generated by the server under the user and post prefix');
select is((select object_key like '%.mp4' from public.post_media where sequence = 2), true, 'extension comes from the mime type');
select is((select count(*)::int from public.post_stats), 2, 'stats row exists for the prepared post');

-- pending visibility
select tests.act_as('00000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.posts where type = 'carousel'), 1, 'author sees own pending post');
select is((select count(*)::int from public.post_media), 2, 'author sees own pending media');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.posts where type = 'carousel'), 0, 'other user does not see pending post');
select is((select count(*)::int from public.post_media), 0, 'other user does not see pending media');
select is((select count(*)::int from public.post_stats), 1, 'other user does not see pending post stats');
select tests.as_anon();
select is((select count(*)::int from public.posts where type = 'carousel'), 0, 'anon does not see pending post');

-- confirm_media / finalize
select tests.as_service();
select throws_ok($$select public.confirm_media('00000000-0000-0000-0000-000000000002', (select id from public.post_media where sequence = 1))$$,
  'PT404', 'media not found', 'only the owner can confirm media');
select lives_ok($$select public.confirm_media('00000000-0000-0000-0000-000000000001', (select id from public.post_media where sequence = 1))$$,
  'first media item confirmed on its own');
select lives_ok($$select public.confirm_media('00000000-0000-0000-0000-000000000001', (select id from public.post_media where sequence = 1))$$,
  'confirm_media is idempotent');
select throws_ok($$select public.finalize_post('00000000-0000-0000-0000-000000000001', (select id from public.posts where type = 'carousel'))$$,
  'PT409', 'media not uploaded', 'cannot finalize while an item is still missing');
select tests.reset();
select is((select status from public.posts where type = 'carousel'), 'pending_upload', 'post stays pending with one item missing');
select is((select count(*)::int from public.post_media where uploaded_at is not null), 1, 'only the confirmed item has uploaded_at');
select tests.as_service();
select lives_ok($$select public.confirm_media('00000000-0000-0000-0000-000000000001', (select id from public.post_media where sequence = 2))$$,
  'second media item confirmed');
select throws_ok($$select public.finalize_post('00000000-0000-0000-0000-000000000002', (select id from public.posts where type = 'carousel'))$$,
  'PT404', 'post not found', 'only the owner can finalize');
select lives_ok($$select public.finalize_post('00000000-0000-0000-0000-000000000001', (select id from public.posts where type = 'carousel'))$$,
  'owner can finalize once every item is confirmed');
select lives_ok($$select public.finalize_post('00000000-0000-0000-0000-000000000001', (select id from public.posts where type = 'carousel'))$$,
  'finalize is idempotent');
select tests.reset();
select is((select status from public.posts where type = 'carousel'), 'posted', 'post is posted after finalize');
select is((select count(*)::int from public.post_media where uploaded_at is not null), 2, 'uploaded_at set on all media');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.posts where type = 'carousel'), 1, 'other user sees posted post');
select is((select count(*)::int from public.post_media), 2, 'other user sees posted media');
select tests.as_anon();
select is((select count(*)::int from public.posts where type = 'carousel'), 1, 'anon sees posted post');
select throws_ok($$update public.post_media set deleted_at = now()$$, '42501', null, 'clients cannot write post_media');

-- delete: owner only, soft, cascades to media
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok($$select public.delete_post((select id from public.posts where type = 'carousel'))$$,
  'PT404', 'post not found', 'other user cannot delete the post');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$select public.delete_post((select id from public.posts where type = 'carousel'))$$, 'owner can delete the post');
select is((select count(*)::int from public.posts where type = 'carousel'), 0, 'deleted post is hidden from its author');
select tests.reset();
select is((select count(*)::int from public.posts where type = 'carousel'), 1, 'the row still exists');
select is((select count(*)::int from public.post_media where deleted_at is not null and purged_at is null), 2, 'media rows are soft-deleted, not removed');
update public.posts set deleted_at = null where type = 'carousel';
select is((select count(*)::int from public.post_media where deleted_at is null), 2, 'restoring the post restores its media');

-- stale drafts
select tests.as_service();
select lives_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'photo', 'stuck', null, '[{"kind":"image","mime_type":"image/png","size_bytes":1000}]'::jsonb)$$, 'second post prepared');
select is(public.cleanup_stale_drafts(), 0, 'fresh pending posts are kept');
select tests.reset();
update public.posts set created_at = now() - interval '2 days' where title = 'stuck';
select tests.as_service();
select is(public.cleanup_stale_drafts(), 1, 'stale pending post is cleaned up');
select tests.reset();
select ok((select deleted_at is not null from public.posts where title = 'stuck'), 'stale draft is soft-deleted');
select is((select count(*)::int from public.posts where type = 'carousel' and deleted_at is null), 1, 'posted posts are never cleaned up');

-- purge
select tests.as_service();
select is((select count(*)::int from public.list_purgeable_media(interval '1 day')), 0, 'nothing listed inside a given grace period');
select tests.reset();
update public.post_media set deleted_at = now() - interval '8 days' where file_name is null and deleted_at is not null;
select tests.as_service();
select is((select count(*)::int from public.list_purgeable_media()), 1, 'media past the grace period is listed');
select is(public.mark_media_purged((select array_agg(id) from public.list_purgeable_media())), 1, 'mark_media_purged marks the row');
select is((select count(*)::int from public.list_purgeable_media()), 0, 'purged media is no longer listed');
select tests.reset();
select is((select count(*)::int from public.post_media), 3, 'media rows are never hard deleted');

-- daily limit: 4 posts per calendar day in Singapore time, every type, deleted posts count
insert into public.posts (user_id, type, status, content)
  select '00000000-0000-0000-0000-000000000002', 'text', 'posted', 'x' from generate_series(1, 4);
select is((select count(*)::int from public.posts where user_id = '00000000-0000-0000-0000-000000000002'), 4, 'four posts in a day are allowed');
select tests.as_service();
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000002', 'photo', 't', 'c', '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000}]'::jsonb)$$,
  'PT429', 'daily post limit reached', 'fifth post is rejected for media posts');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok($$insert into public.posts (user_id, type, status, content) values ('00000000-0000-0000-0000-000000000002', 'text', 'posted', 'x')$$,
  'PT429', 'daily post limit reached', 'fifth post is rejected for text posts');
select tests.reset();
update public.posts set deleted_at = now() where id = (select id from public.posts where user_id = '00000000-0000-0000-0000-000000000002' limit 1);
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok($$insert into public.posts (user_id, type, status, content) values ('00000000-0000-0000-0000-000000000002', 'text', 'posted', 'x')$$,
  'PT429', 'daily post limit reached', 'deleted posts still count towards the limit');
select tests.reset();
-- one post just before today's Singapore midnight stops counting
update public.posts
   set created_at = date_trunc('day', now() at time zone 'Asia/Singapore') at time zone 'Asia/Singapore' - interval '1 minute'
 where id = (select id from public.posts where user_id = '00000000-0000-0000-0000-000000000002' limit 1);
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$insert into public.posts (user_id, type, status, content) values ('00000000-0000-0000-0000-000000000002', 'text', 'posted', 'x')$$,
  'a post from before midnight Singapore time no longer counts');
select tests.reset();
-- a post at exactly midnight Singapore time counts for the new day
update public.posts
   set created_at = date_trunc('day', now() at time zone 'Asia/Singapore') at time zone 'Asia/Singapore'
 where id = (select id from public.posts where user_id = '00000000-0000-0000-0000-000000000002' order by created_at limit 1);
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok($$insert into public.posts (user_id, type, status, content) values ('00000000-0000-0000-0000-000000000002', 'text', 'posted', 'x')$$,
  'PT429', 'daily post limit reached', 'a post at midnight Singapore time counts for the new day');
select tests.reset();

-- file swap: replace_media / commit_post_media
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000004', 'swap@example.com');
insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000004', 'swapper');
select tests.as_service();
select lives_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000004', 'photo', 't', 'c', '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000}]'::jsonb)$$, 'swap fixture prepared');
select tests.reset();
create temp table swap on commit drop as
  select m.id as old_id, m.post_id, m.object_key as old_key from public.post_media m
   join public.posts p on p.id = m.post_id where p.user_id = '00000000-0000-0000-0000-000000000004';
grant all on swap to service_role, anon;
select tests.as_service();
select lives_ok($$select public.confirm_media('00000000-0000-0000-0000-000000000004', (select old_id from swap))$$, 'swap fixture confirmed');
select lives_ok($$select public.finalize_post('00000000-0000-0000-0000-000000000004', (select post_id from swap))$$, 'swap fixture finalized');
select throws_ok($$select public.replace_media('00000000-0000-0000-0000-000000000001', (select old_id from swap), '{"kind":"image","mime_type":"image/png","size_bytes":2000}'::jsonb)$$,
  'PT404', 'media not found', 'only the owner can replace a file');
select throws_ok($$select public.replace_media('00000000-0000-0000-0000-000000000004', (select old_id from swap), '{"kind":"video","mime_type":"video/mp4","size_bytes":2000}'::jsonb)$$,
  '22023', null, 'replacement must fit the post type');
select lives_ok($$select public.replace_media('00000000-0000-0000-0000-000000000004', (select old_id from swap), '{"kind":"image","mime_type":"image/png","size_bytes":2000}'::jsonb)$$,
  'owner can start a file swap');
select tests.reset();
select is((select count(*)::int from public.post_media where post_id = (select post_id from swap) and deleted_at is null), 2, 'pending replacement row exists beside the old file');
select tests.as_anon();
select is((select string_agg(object_key, ',') from public.post_media where post_id = (select post_id from swap)), (select old_key from swap), 'clients still see only the old file during the swap');
select tests.as_service();
select throws_ok($$select public.commit_post_media('00000000-0000-0000-0000-000000000004', (select post_id from swap))$$, 'PT409', 'media not uploaded', 'cannot commit before the new file is confirmed');
select lives_ok($$select public.replace_media('00000000-0000-0000-0000-000000000004', (select old_id from swap), '{"kind":"image","mime_type":"image/webp","size_bytes":3000}'::jsonb)$$,
  'swapping the same slot again is allowed');
select tests.reset();
select is((select count(*)::int from public.post_media where replaces_media_id = (select old_id from swap) and deleted_at is null), 1, 'a second swap discards the previous pending file');
select tests.as_service();
select lives_ok($$select public.confirm_media('00000000-0000-0000-0000-000000000004', (select id from public.post_media where replaces_media_id = (select old_id from swap) and deleted_at is null))$$, 'new file confirmed');
select is((select jsonb_array_length(public.commit_post_media('00000000-0000-0000-0000-000000000004', (select post_id from swap)))), 1, 'commit returns the replaced file for deletion');
select is((select jsonb_array_length(public.commit_post_media('00000000-0000-0000-0000-000000000004', (select post_id from swap)))), 0, 'commit is idempotent');
select tests.reset();
select ok((select deleted_at is not null from public.post_media where id = (select old_id from swap)), 'old file is flagged deleted after commit');
select tests.as_anon();
select is((select count(*)::int from public.post_media where post_id = (select post_id from swap)), 1, 'clients see exactly one file after commit');
select is((select sequence::int from public.post_media where post_id = (select post_id from swap)), 1, 'the new file keeps the slot');
select tests.as_service();
select lives_ok($$select public.replace_media('00000000-0000-0000-0000-000000000004', (select id from public.post_media where post_id = (select post_id from swap) and deleted_at is null and replaces_media_id is null), '{"kind":"image","mime_type":"image/png","size_bytes":2000}'::jsonb)$$, 'another swap started');
select is(public.cleanup_stale_drafts(interval '-1 second'), 0, 'cleanup reports no stale posts');
select tests.reset();
select is((select count(*)::int from public.post_media where post_id = (select post_id from swap) and deleted_at is null), 1, 'cleanup discards a swap that was never committed');

-- daily upload limit: 40 files per Singapore calendar day, replacements and deleted files count
insert into public.post_media (post_id, kind, object_key, preview_key, mime_type, size_bytes, sequence, deleted_at)
  select (select post_id from swap), 'image', 'fill/' || g, 'fill/' || g || 'p', 'image/jpeg', 1, 1, now()
    from generate_series(1, 40 - (select count(*)::int from public.post_media m join public.posts p on p.id = m.post_id where p.user_id = '00000000-0000-0000-0000-000000000004')) g;
select tests.as_service();
select throws_ok($$select public.replace_media('00000000-0000-0000-0000-000000000004', (select id from public.post_media where post_id = (select post_id from swap) and deleted_at is null and replaces_media_id is null), '{"kind":"image","mime_type":"image/png","size_bytes":2000}'::jsonb)$$,
  'PT429', 'daily upload limit reached', 'the 41st upload of the day is rejected');
select tests.reset();
update public.post_media set created_at = date_trunc('day', now() at time zone 'Asia/Singapore') at time zone 'Asia/Singapore' - interval '1 minute'
 where object_key = 'fill/1';
select tests.as_service();
select lives_ok($$select public.replace_media('00000000-0000-0000-0000-000000000004', (select id from public.post_media where post_id = (select post_id from swap) and deleted_at is null and replaces_media_id is null), '{"kind":"image","mime_type":"image/png","size_bytes":2000}'::jsonb)$$,
  'a file from before midnight Singapore time no longer counts');
select tests.reset();

-- discard a pending post
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000005', 'discard@example.com');
insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000005', 'discarder');
select tests.as_service();
select lives_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000005', 'carousel', 't', 'c', '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000},{"kind":"image","mime_type":"image/png","size_bytes":1000}]'::jsonb)$$, 'discard fixture prepared');
select tests.reset();
create temp table disc on commit drop as select id as post_id from public.posts where user_id = '00000000-0000-0000-0000-000000000005';
grant all on disc to service_role, anon, authenticated;
select tests.as_service();
select lives_ok($$select public.confirm_media('00000000-0000-0000-0000-000000000005', (select id from public.post_media where post_id = (select post_id from disc) and sequence = 1))$$, 'one file was uploaded before the discard');
select throws_ok($$select public.discard_pending_post('00000000-0000-0000-0000-000000000001', (select post_id from disc))$$, 'PT404', 'post not found', 'only the owner can discard');
select is((select jsonb_array_length(public.discard_pending_post('00000000-0000-0000-0000-000000000005', (select post_id from disc)))), 2, 'discard returns every file to delete from the bucket, uploaded or not');
select is((select jsonb_array_length(public.discard_pending_post('00000000-0000-0000-0000-000000000005', (select post_id from disc)))), 2, 'discard is idempotent until the files are marked purged');
select lives_ok($$select public.mark_media_purged(array(select id from public.post_media where post_id = (select post_id from disc)))$$, 'files marked purged');
select is((select jsonb_array_length(public.discard_pending_post('00000000-0000-0000-0000-000000000005', (select post_id from disc)))), 0, 'nothing left to delete afterwards');
select tests.reset();
select ok((select deleted_at is not null from public.posts where id = (select post_id from disc)), 'post is soft-deleted');
select is((select count(*)::int from public.post_media where post_id = (select post_id from disc) and deleted_at is null), 0, 'all media rows are flagged deleted');
select tests.act_as('00000000-0000-0000-0000-000000000005');
select is((select count(*)::int from public.posts where id = (select post_id from disc)), 0, 'the owner no longer sees the discarded post');
select tests.as_service();
select throws_ok($$select public.discard_pending_post('00000000-0000-0000-0000-000000000001', (select id from public.posts where user_id = '00000000-0000-0000-0000-000000000001' and status = 'posted' limit 1))$$, 'PT404', 'post not found', 'a posted post cannot be discarded');
select tests.as_anon();
select throws_ok($$select public.discard_pending_post('00000000-0000-0000-0000-000000000005', gen_random_uuid())$$, '42501', null, 'anon cannot call discard_pending_post');
select tests.reset();

-- delete a posted media post, files and all
create temp table del on commit drop as
  select id as post_id from public.posts where type = 'carousel' and status = 'posted' and deleted_at is null;
grant all on del to service_role, anon, authenticated;
select tests.as_service();
select throws_ok($$select public.delete_media_post('00000000-0000-0000-0000-000000000002', (select post_id from del))$$, 'PT404', 'post not found', 'only the owner can delete a media post');
select is((select jsonb_array_length(public.delete_media_post('00000000-0000-0000-0000-000000000001', (select post_id from del)))), 2, 'delete returns the files to remove');
select is((select jsonb_array_length(public.delete_media_post('00000000-0000-0000-0000-000000000001', (select post_id from del)))), 2, 'delete is idempotent until the files are marked purged');
select tests.reset();
select ok((select deleted_at is not null from public.posts where id = (select post_id from del)), 'deleted media post is soft-deleted');
select is((select count(*)::int from public.post_media where post_id = (select post_id from del) and deleted_at is null), 0, 'its media rows are flagged deleted');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select throws_ok($$select public.delete_media_post('00000000-0000-0000-0000-000000000001', (select post_id from del))$$, '42501', null, 'users cannot call delete_media_post');
select tests.reset();

select * from finish();
rollback;
