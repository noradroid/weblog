-- Posts, media, visibility, upload lifecycle functions
begin;
select plan(66);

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
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'video', 't', 'c', '[{"kind":"video","mime_type":"video/mp4","size_bytes":104857601}]'::jsonb)$$,
  '22023', null, 'video over 100 MiB rejected');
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

-- finalize
select tests.as_service();
select throws_ok($$select public.finalize_post('00000000-0000-0000-0000-000000000002', (select id from public.posts where type = 'carousel'))$$,
  'P0002', 'post not found', 'only the owner can finalize');
select lives_ok($$select public.finalize_post('00000000-0000-0000-0000-000000000001', (select id from public.posts where type = 'carousel'))$$,
  'owner can finalize');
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
  'P0002', 'post not found', 'other user cannot delete the post');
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
select is((select count(*)::int from public.list_purgeable_media()), 0, 'nothing purgeable inside the grace period');
select tests.reset();
update public.post_media set deleted_at = now() - interval '8 days' where file_name is null and deleted_at is not null;
select tests.as_service();
select is((select count(*)::int from public.list_purgeable_media()), 1, 'media past the grace period is listed');
select is(public.mark_media_purged((select array_agg(id) from public.list_purgeable_media())), 1, 'mark_media_purged marks the row');
select is((select count(*)::int from public.list_purgeable_media()), 0, 'purged media is no longer listed');
select tests.reset();
select is((select count(*)::int from public.post_media), 3, 'media rows are never hard deleted');

-- daily quota
insert into public.posts (user_id, type, status, content)
  select '00000000-0000-0000-0000-000000000002', 'text', 'posted', 'x' from generate_series(1, 100);
select tests.as_service();
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000002', 'photo', 't', 'c', '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000}]'::jsonb)$$,
  '54000', 'daily post limit reached', 'daily post limit enforced');
select tests.reset();

select * from finish();
rollback;
