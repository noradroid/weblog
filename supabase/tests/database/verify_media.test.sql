-- verify_media: checking uploads against storage.objects, and finalizing in the same call
begin;
select plan(24);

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
-- A file in the media bucket with the metadata Storage records for an upload.
create function tests.put(p_key text, p_mime text, p_size bigint, p_at timestamptz default now()) returns void language sql as $f$
  insert into storage.objects (bucket_id, name, created_at, metadata)
  values ('media', p_key, p_at, jsonb_build_object('mimetype', p_mime, 'size', p_size));
$f$;
create table tests.posts (name text primary key, result jsonb);

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'a@example.com'),
  ('00000000-0000-0000-0000-000000000002', 'b@example.com');
insert into public.user_profiles (id, username) values
  ('00000000-0000-0000-0000-000000000001', 'alice'),
  ('00000000-0000-0000-0000-000000000002', 'bobby');

insert into tests.posts values
  ('carousel', public.prepare_post('00000000-0000-0000-0000-000000000001', 'carousel', null, null,
    '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000},{"kind":"video","mime_type":"video/mp4","size_bytes":2000}]', '{}')),
  ('late', public.prepare_post('00000000-0000-0000-0000-000000000001', 'photo', null, null,
    '[{"kind":"image","mime_type":"image/png","size_bytes":500}]', '{}')),
  ('single', public.prepare_post('00000000-0000-0000-0000-000000000001', 'photo', null, null,
    '[{"kind":"image","mime_type":"image/webp","size_bytes":700}]', '{}'));

create function tests.post(p_name text) returns uuid language sql as $f$
  select (result ->> 'post_id')::uuid from tests.posts where name = p_name;
$f$;
create function tests.media(p_name text, p_seq int) returns jsonb language sql as $f$
  select m from tests.posts, jsonb_array_elements(result -> 'media') m where name = p_name and (m ->> 'sequence')::int = p_seq;
$f$;
create function tests.mid(p_name text, p_seq int) returns uuid language sql as $f$
  select (tests.media(p_name, p_seq) ->> 'id')::uuid;
$f$;
grant usage on schema tests to service_role;
grant execute on all functions in schema tests to anon, authenticated, service_role;
grant select on tests.posts to anon, authenticated, service_role;

-- permissions
select tests.as_anon();
select throws_ok($$select public.verify_media('00000000-0000-0000-0000-000000000001', tests.post('carousel'), null, true)$$,
  '42501', null, 'anon cannot call verify_media');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select throws_ok($$select public.verify_media('00000000-0000-0000-0000-000000000001', tests.post('carousel'), null, true)$$,
  '42501', null, 'a signed-in user cannot call verify_media');
select tests.as_service();
select lives_ok($$select public.verify_media('00000000-0000-0000-0000-000000000001', tests.post('carousel'), null, false)$$,
  'service role can call verify_media');
select tests.reset();

-- arguments and ownership
select throws_ok($$select public.verify_media('00000000-0000-0000-0000-000000000001', tests.post('carousel'), array[tests.mid('carousel', 1)])$$,
  '22023', null, 'a post and media ids together are refused');
select throws_ok($$select public.verify_media('00000000-0000-0000-0000-000000000001', null, null)$$,
  '22023', null, 'neither a post nor media ids is refused');
select throws_ok($$select public.verify_media('00000000-0000-0000-0000-000000000002', tests.post('carousel'), null, true)$$,
  'PT404', null, 'someone else''s post is not found');
select throws_ok($$select public.verify_media('00000000-0000-0000-0000-000000000002', null, array[tests.mid('carousel', 1)])$$,
  'PT404', null, 'someone else''s media is not found');

-- nothing uploaded yet
select is(public.verify_media('00000000-0000-0000-0000-000000000001', tests.post('carousel'), null, true) -> 'missing',
  jsonb_build_array(tests.mid('carousel', 1), tests.mid('carousel', 2)),
  'files not in the bucket come back as missing');
select is((select status from public.posts where id = tests.post('carousel')), 'pending_upload', 'post stays pending while files are missing');

-- one right, one with the wrong size
select tests.put(tests.media('carousel', 1) ->> 'object_key', 'image/jpeg', 1000);
select tests.put(tests.media('carousel', 1) ->> 'preview_key', 'image/webp', 3000);
select tests.put(tests.media('carousel', 2) ->> 'object_key', 'video/mp4', 1999);
select tests.put(tests.media('carousel', 2) ->> 'preview_key', 'image/webp', 3000);
insert into tests.posts values ('carousel_try1', public.verify_media('00000000-0000-0000-0000-000000000001', tests.post('carousel'), null, true));
select is((select result -> 'confirmed' from tests.posts where name = 'carousel_try1'), jsonb_build_array(tests.mid('carousel', 1)),
  'the matching file is confirmed');
select is((select result #>> '{rejected,0,reason}' from tests.posts where name = 'carousel_try1'), 'upload_mismatch',
  'a file of the wrong size is rejected as a mismatch');
select is((select result #>> '{rejected,0,object_key}' from tests.posts where name = 'carousel_try1'), tests.media('carousel', 2) ->> 'object_key',
  'a rejected file comes back with its key, for the caller to remove');
select is((select result -> 'finalized' from tests.posts where name = 'carousel_try1'), 'false'::jsonb, 'not finalized while a file is rejected');
select isnt((select uploaded_at from public.post_media where id = tests.mid('carousel', 1)), null, 'the confirmed file is marked uploaded');
select is((select uploaded_at from public.post_media where id = tests.mid('carousel', 2)), null, 'the rejected file is not marked uploaded');

-- the file is sent again, right this time
update storage.objects set metadata = metadata || '{"size": 2000, "mimetype": "video/mp4; codecs=avc1"}'
 where bucket_id = 'media' and name = tests.media('carousel', 2) ->> 'object_key';
select is(public.verify_media('00000000-0000-0000-0000-000000000001', tests.post('carousel'), null, true) -> 'finalized', 'true'::jsonb,
  'finalized once every file matches (content type parameters ignored)');
select is((select status from public.posts where id = tests.post('carousel')), 'posted', 'the post is published');
select is(public.verify_media('00000000-0000-0000-0000-000000000001', tests.post('carousel'), null, true),
  '{"confirmed": [], "missing": [], "rejected": [], "finalized": true}'::jsonb, 'calling it again changes nothing');

-- uploaded after the link's hour
select tests.put(tests.media('late', 1) ->> 'object_key', 'image/png', 500, now() + interval '2 hours');
select tests.put(tests.media('late', 1) ->> 'preview_key', 'image/webp', 100);
select is(public.verify_media('00000000-0000-0000-0000-000000000001', tests.post('late'), null, true) #>> '{rejected,0,reason}', 'upload_expired',
  'a file uploaded more than an hour after signing is rejected as expired');

-- one file by id (media/confirm), preview checks
select tests.put(tests.media('single', 1) ->> 'object_key', 'image/webp', 700);
select tests.put(tests.media('single', 1) ->> 'preview_key', 'image/png', 100);
select is(public.verify_media('00000000-0000-0000-0000-000000000001', null, array[tests.mid('single', 1)]) #>> '{rejected,0,reason}', 'upload_mismatch',
  'a preview that is not WebP or JPEG is rejected');
update storage.objects set metadata = jsonb_build_object('mimetype', 'image/jpeg', 'size', 3 * 1024 * 1024)
 where bucket_id = 'media' and name = tests.media('single', 1) ->> 'preview_key';
select is(public.verify_media('00000000-0000-0000-0000-000000000001', null, array[tests.mid('single', 1)]) #>> '{rejected,0,reason}', 'upload_mismatch',
  'a preview over 2 MiB is rejected');
update storage.objects set metadata = null
 where bucket_id = 'media' and name = tests.media('single', 1) ->> 'preview_key';
select is(public.verify_media('00000000-0000-0000-0000-000000000001', null, array[tests.mid('single', 1)]) #>> '{rejected,0,reason}', 'upload_mismatch',
  'a file with no metadata is rejected, not confirmed');
update storage.objects set metadata = jsonb_build_object('mimetype', 'image/jpeg', 'size', 100)
 where bucket_id = 'media' and name = tests.media('single', 1) ->> 'preview_key';
select is(public.verify_media('00000000-0000-0000-0000-000000000001', null, array[tests.mid('single', 1)]) -> 'confirmed', jsonb_build_array(tests.mid('single', 1)),
  'one file is confirmed by id');
select is((select status from public.posts where id = tests.post('single')), 'pending_upload', 'confirming by id does not publish the post');

select * from finish();
rollback;
