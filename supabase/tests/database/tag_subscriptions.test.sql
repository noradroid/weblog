-- Tag subscriptions
begin;
select plan(11);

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
  ('00000000-0000-0000-0000-000000000003', 'c@example.com');
insert into public.user_profiles (id, username) values
  ('00000000-0000-0000-0000-000000000001', 'alice'),
  ('00000000-0000-0000-0000-000000000002', 'bobby'),
  ('00000000-0000-0000-0000-000000000003', 'carol');

-- tag subscriptions
select tests.act_as('00000000-0000-0000-0000-000000000003');
select lives_ok($$insert into public.user_tag_subscriptions (user_id, tag) values ('00000000-0000-0000-0000-000000000003', 'rust')$$, 'carol subscribes to a tag');
select lives_ok($$insert into public.user_tag_subscriptions (user_id, tag) values ('00000000-0000-0000-0000-000000000003', 'monsoon')$$, 'a tag nobody has posted yet is fine');
select throws_ok($$insert into public.user_tag_subscriptions (user_id, tag) values ('00000000-0000-0000-0000-000000000001', 'rust')$$, '42501', null, 'cannot subscribe someone else');
select throws_ok($$insert into public.user_tag_subscriptions (user_id, tag) values ('00000000-0000-0000-0000-000000000003', 'Not A Tag')$$, '23514', null, 'tag format is enforced');
select throws_ok($$insert into public.user_tag_subscriptions (user_id, tag, created_at) values ('00000000-0000-0000-0000-000000000003', 'x', now())$$, '42501', null, 'clients cannot set created_at');
select is((select array_agg(tag order by tag) from public.user_tag_subscriptions), array['monsoon', 'rust'], 'carol sees her subscriptions');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.user_tag_subscriptions), 0, 'subscriptions are private');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select lives_ok($$delete from public.user_tag_subscriptions where tag = 'monsoon'$$, 'carol unsubscribes');
select is((select count(*)::int from public.user_tag_subscriptions), 1, 'one subscription left');
select tests.as_anon();
select throws_ok($$select * from public.user_tag_subscriptions$$, '42501', null, 'anon cannot read subscriptions');
select tests.reset();

select tests.act_as('00000000-0000-0000-0000-000000000003');
select lives_ok($$insert into public.user_tag_subscriptions (user_id, tag) values ('00000000-0000-0000-0000-000000000003', '咖啡')$$, 'subscribe to a non-ASCII tag');
select tests.reset();

select * from finish();
rollback;
