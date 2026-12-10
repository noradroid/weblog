-- The media bucket and the orphan sweep
begin;
select plan(11);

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

insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000001', 'a@example.com');
insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000001', 'alice');

-- bucket
select is((select public from storage.buckets where id = 'media'), true, 'media bucket exists and is public');
select is((select file_size_limit from storage.buckets where id = 'media'), 52428800::bigint, 'bucket size limit is 50 MiB, same as c_max_video');
select is((select array(select unnest(allowed_mime_types) order by 1) from storage.buckets where id = 'media'),
  array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm'],
  'bucket mime types match add_media_item');
select lives_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'video', 't', 'c', '[{"kind":"video","mime_type":"video/mp4","size_bytes":52428800}]'::jsonb)$$,
  'a 50 MiB video is accepted');

-- browsers cannot write to the bucket with their own JWT
select tests.act_as('00000000-0000-0000-0000-000000000001');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('media', 'u/00000000-0000-0000-0000-000000000001/x.jpg')$$,
  '42501', null, 'signed-in user cannot insert into the media bucket directly');
select tests.as_anon();
select throws_ok($$insert into storage.objects (bucket_id, name) values ('media', 'anon.jpg')$$,
  '42501', null, 'anon cannot insert into the media bucket');
select tests.reset();

-- orphan sweep
create temp table live as
  select object_key, preview_key from public.post_media
   where post_id = (select id from public.posts where user_id = '00000000-0000-0000-0000-000000000001' limit 1);
insert into storage.objects (bucket_id, name, created_at) values
  ('media', (select object_key from live),  now() - interval '2 hours'),
  ('media', (select preview_key from live), now() - interval '2 hours'),
  ('media', 'u/old-orphan.jpg',             now() - interval '2 hours'),
  ('media', 'u/young-orphan.jpg',           now() - interval '1 minute');

select is((select array_agg(name) from public.list_orphan_media_objects()), array['u/old-orphan.jpg'],
  'only old files with no live row are orphans');
select is((select count(*)::int from public.list_orphan_media_objects(interval '0 seconds')), 2,
  'p_min_age controls how new an orphan can be');

update public.post_media set purged_at = now() where object_key = (select object_key from live);
select is((select count(*)::int from public.list_orphan_media_objects()), 3,
  'files of a purged row are orphans (upload landed after the purge)');

select tests.as_anon();
select throws_ok($$select public.list_orphan_media_objects()$$, '42501', null, 'anon cannot list orphans');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select throws_ok($$select public.list_orphan_media_objects()$$, '42501', null, 'signed-in user cannot list orphans');
select tests.reset();

select * from finish();
rollback;
