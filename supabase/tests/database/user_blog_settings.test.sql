-- Blog customisation: public read, owner-only write, value checks
begin;
select plan(22);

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

-- owner writes, in the shape PostgREST uses for an upsert
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$insert into public.user_blog_settings (user_id) values ('00000000-0000-0000-0000-000000000001')$$,
  'user can create own settings');
select is((select layout from public.user_blog_settings), 'grid', 'layout defaults to grid');
select lives_ok($$insert into public.user_blog_settings (user_id, blog_name, description, layout)
  values ('00000000-0000-0000-0000-000000000001', 'Slow mornings', E'Notes.\nAnd tape decks.', 'feed')
  on conflict (user_id) do update set user_id = excluded.user_id, blog_name = excluded.blog_name,
    description = excluded.description, layout = excluded.layout$$, 'user can upsert own settings');
select is((select blog_name || '/' || layout from public.user_blog_settings), 'Slow mornings/feed', 'upsert is stored');

-- values
select is((select palette from public.user_blog_settings), 'mist', 'palette defaults to mist');
select lives_ok($$update public.user_blog_settings set palette = 'heather'$$, 'user can set a palette');
select throws_ok($$update public.user_blog_settings set palette = 'beige'$$, '23514', null, 'unknown palette rejected');
select throws_ok($$update public.user_blog_settings set palette = null$$, '23502', null, 'palette cannot be unset');
select is((select effect from public.user_blog_settings), 'none', 'no effect by default');
select lives_ok($$update public.user_blog_settings set effect = 'snow'$$, 'user can set an effect');
select throws_ok($$update public.user_blog_settings set effect = 'lasers'$$, '23514', null, 'unknown effect rejected');
select throws_ok($$update public.user_blog_settings set layout = 'masonry'$$, '23514', null, 'unknown layout rejected');
select throws_ok($$update public.user_blog_settings set blog_name = '  '$$, '23514', null, 'blank name rejected');
select throws_ok($$update public.user_blog_settings set blog_name = repeat('a', 41)$$, '23514', null, 'name over 40 rejected');
select throws_ok($$update public.user_blog_settings set blog_name = E'a\nb'$$, '23514', null, 'name with a line break rejected');
select throws_ok($$update public.user_blog_settings set description = repeat('a', 301)$$, '23514', null, 'description over 300 rejected');
select throws_ok($$update public.user_blog_settings set user_id = '00000000-0000-0000-0000-000000000002'$$,
  '42501', null, 'user cannot hand their row to someone else');
select throws_ok($$delete from public.user_blog_settings$$, '42501', null, 'client cannot delete settings');

-- someone else
select tests.act_as('00000000-0000-0000-0000-000000000002');
select throws_ok($$insert into public.user_blog_settings (user_id) values ('00000000-0000-0000-0000-000000000001')$$,
  '42501', null, 'user cannot create settings for someone else');
update public.user_blog_settings set blog_name = 'Hijacked' where user_id = '00000000-0000-0000-0000-000000000001';

-- visitors
select tests.as_anon();
select is((select blog_name from public.user_blog_settings), 'Slow mornings', 'anon reads settings, unchanged by another user');
select throws_ok($$insert into public.user_blog_settings (user_id) values ('00000000-0000-0000-0000-000000000002')$$,
  '42501', null, 'anon cannot create settings');
select throws_ok($$update public.user_blog_settings set layout = 'grid'$$, '42501', null, 'anon cannot change settings');
select tests.reset();

select * from finish();
rollback;
