-- Text posts with images: prepare_post('text', ...) with 1 to 10 images and the post's text
begin;
select plan(12);

insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000001', 'a@example.com');
insert into public.user_profiles (id, username) values ('00000000-0000-0000-0000-000000000001', 'alice');

create temp table img as select '{"kind":"image","mime_type":"image/jpeg","size_bytes":1000,"width":10,"height":10}'::jsonb as j;
create temp table vid as select '{"kind":"video","mime_type":"video/mp4","size_bytes":1000,"width":10,"height":10,"duration_seconds":3}'::jsonb as j;
grant select on img, vid to service_role;

set local role service_role;
create temp table made as
  select public.prepare_post('00000000-0000-0000-0000-000000000001', 'text', 'Trip', 'ignored caption',
    jsonb_build_array((select j from img), (select j from img)), 'public',
    E'Day one #travel\n\n![The harbour](media:1)\n\nDay two\n\n![](media:2)') as r;
reset role;

select ok((select r ? 'post_id' from made), 'prepare_post makes a text post with images');
select is((select type from public.posts where id = (select (r ->> 'post_id')::uuid from made)), 'text', 'its type is text');
select is((select status from public.posts where id = (select (r ->> 'post_id')::uuid from made)), 'pending_upload', 'it waits for its uploads');
select ok((select content like 'Day one #travel%![The harbour](media:1)%' from public.posts where id = (select (r ->> 'post_id')::uuid from made)), 'its text is stored, image markers included');
select is((select caption from public.posts where id = (select (r ->> 'post_id')::uuid from made)), null, 'a text post keeps no caption');
select is((select count(*)::int from public.post_media where post_id = (select (r ->> 'post_id')::uuid from made)), 2, 'it has both images');
select is((select array_agg(sequence::int order by sequence) from public.post_media where post_id = (select (r ->> 'post_id')::uuid from made)), array[1, 2], 'numbered 1 and 2, as the markers say');
select is((select array_agg(tag) from public.post_tags where post_id = (select (r ->> 'post_id')::uuid from made)), array['travel'], 'tags come from its text');

set local role service_role;
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'text', null, null, '[]'::jsonb, 'public', 'words')$$,
  '22023', 'text post needs 1 to 10 images', 'a text post through prepare_post needs an image');
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'text', null, null, jsonb_build_array((select j from vid)), 'public', 'words')$$,
  '22023', 'text post images must be images', 'and no videos');
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'text', null, null, jsonb_build_array((select j from img)), 'public', '  ')$$,
  '22023', 'text post needs text', 'and some text');
select throws_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000001', 'text', null, null,
  (select jsonb_agg(j) from img, generate_series(1, 11)), 'public', 'words')$$,
  '22023', 'text post needs 1 to 10 images', 'and at most 10 images');
reset role;

select * from finish();
rollback;
