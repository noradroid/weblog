-- Saves
begin;
select plan(10);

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

insert into public.posts (id, user_id, type, status, content, deleted_at) values
  ('10000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-000000000001', 'text', 'posted', 'D', now());

-- saves
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$insert into public.user_saves (user_id, post_id) values ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001')$$, 'user can save a post');
select throws_ok($$insert into public.user_saves (user_id, post_id) values ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001')$$, '23505', null, 'a post is saved once per user');
select throws_ok($$insert into public.user_saves (user_id, post_id) values ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000009')$$, '42501', null, 'cannot save a pending post');
select throws_ok($$insert into public.user_saves (user_id, post_id) values ('00000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001')$$, '42501', null, 'cannot save as someone else');
select throws_ok($$insert into public.user_saves (user_id, post_id) values ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000008')$$, '42501', null, 'cannot save a deleted post');
select throws_ok($$update public.user_saves set post_id = '10000000-0000-0000-0000-000000000009'$$, '42501', null, 'saves cannot be changed');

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
