-- Saves with folders (needs migrations_hold/save_folders.sql)
begin;
select plan(23);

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
  ('00000000-0000-0000-0000-000000000002', 'b@example.com');
insert into public.user_profiles (id, username) values
  ('00000000-0000-0000-0000-000000000001', 'alice'),
  ('00000000-0000-0000-0000-000000000002', 'bobby');
insert into public.posts (id, user_id, type, status, content) values
  ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'P');
insert into public.posts (id, user_id, type, status, caption) values
  ('10000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-000000000001', 'photo', 'pending_upload', 'pending');
insert into public.save_folders (id, user_id, name) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'alice folder');

insert into public.posts (id, user_id, type, status, content, deleted_at) values
  ('10000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'D', now());

-- folders
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$insert into public.save_folders (user_id, name) values ('00000000-0000-0000-0000-000000000002', 'recipes')$$, 'user can create a folder');
select throws_ok($$insert into public.save_folders (user_id, name) values ('00000000-0000-0000-0000-000000000002', 'recipes')$$, '23505', null, 'folder names are unique per user');
select throws_ok($$insert into public.save_folders (user_id, name) values ('00000000-0000-0000-0000-000000000002', '')$$, '23514', null, 'empty folder name rejected');
select throws_ok($$insert into public.save_folders (user_id, name) values ('00000000-0000-0000-0000-000000000001', 'sneaky')$$, '42501', null, 'cannot create a folder for someone else');
select is((select count(*)::int from public.save_folders), 1, 'folders are private');
select tests.reset();
update public.save_folders set updated_at = now() - interval '1 day';
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$update public.save_folders set name = 'cooking' where name = 'recipes'$$, 'user can rename a folder');
select tests.reset();
select ok((select updated_at > now() - interval '1 hour' from public.save_folders where name = 'cooking'), 'rename bumps updated_at');
select tests.as_anon();
select throws_ok($$select count(*) from public.save_folders$$, '42501', null, 'anon has no access to folders');

-- saves
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$insert into public.user_saves (user_id, post_id) values ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001')$$, 'user can save a post');
select throws_ok($$insert into public.user_saves (user_id, post_id) values ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001')$$, '23505', null, 'a post is saved once per user');
select throws_ok($$insert into public.user_saves (user_id, post_id) values ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000009')$$, '42501', null, 'cannot save a pending post');
select throws_ok($$insert into public.user_saves (user_id, post_id) values ('00000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001')$$, '42501', null, 'cannot save as someone else');
select throws_ok($$insert into public.user_saves (user_id, post_id) values ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000008')$$, '42501', null, 'cannot save a deleted post');
select lives_ok($$update public.user_saves set save_folder_id = (select id from public.save_folders where name = 'cooking')$$, 'user can move a save into their folder');
select throws_ok($$update public.user_saves set save_folder_id = '30000000-0000-0000-0000-000000000001'$$, '23503', null, 'cannot file a save into someone else''s folder');
select throws_ok($$update public.user_saves set post_id = '10000000-0000-0000-0000-000000000009'$$, '42501', null, 'only the folder can be changed');
select is((select count(*)::int from public.user_saves where save_folder_id is not null), 1, 'save is in the folder');
select lives_ok($$delete from public.save_folders where name = 'cooking'$$, 'user can delete a folder');
select is((select count(*)::int from public.user_saves where save_folder_id is null), 1, 'deleting a folder keeps its saves, unfiled');

select tests.act_as('00000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.user_saves), 0, 'saves are private');
select tests.as_anon();
select throws_ok($$select count(*) from public.user_saves$$, '42501', null, 'anon has no access to saves');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$delete from public.user_saves$$, 'unsave works');
select is((select count(*)::int from public.user_saves), 0, 'save removed');
select tests.reset();

select * from finish();
rollback;
