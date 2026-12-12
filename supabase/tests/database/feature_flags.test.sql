-- Feature flags: public read, nobody but postgres writes, value checks
begin;
select plan(14);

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

insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000001', 'a@example.com');

-- seeded flag
select is((select value from public.feature_flags where feature_flag = 'dev_mode'), 'true'::jsonb, 'dev_mode is true');
select is((select default_value from public.feature_flags where feature_flag = 'dev_mode'), 'false'::jsonb, 'dev_mode defaults to false');

-- values (as postgres)
select throws_ok($$insert into public.feature_flags (feature_flag, value, default_value, possible_values)
  values ('x', '"maybe"', 'false', '[true, false]')$$, '23514', null, 'value outside possible_values rejected');
select throws_ok($$insert into public.feature_flags (feature_flag, value, default_value, possible_values)
  values ('dev_mode', 'true', 'false', '[true, false]')$$, '23505', null, 'duplicate live flag rejected');
select throws_ok($$insert into public.feature_flags (feature_flag, value, default_value)
  values ('Bad Name', 'true', 'false')$$, '23514', null, 'bad flag name rejected');
update public.feature_flags set deleted_at = now() where feature_flag = 'dev_mode';
select lives_ok($$insert into public.feature_flags (feature_flag, value, default_value, possible_values)
  values ('dev_mode', 'false', 'false', '[true, false]')$$, 'a deleted flag can be recreated');

-- anon: reads live flags only, can't write
select tests.as_anon();
select is((select count(*)::int from public.feature_flags where feature_flag = 'dev_mode'), 1, 'anon sees only the live flag');
select throws_ok($$insert into public.feature_flags (feature_flag, value, default_value) values ('y', 'true', 'false')$$,
  '42501', null, 'anon cannot insert');
select throws_ok($$update public.feature_flags set value = 'true'$$, '42501', null, 'anon cannot update');
reset role;

-- authenticated: same
select tests.act_as('00000000-0000-0000-0000-000000000001');
select throws_ok($$insert into public.feature_flags (feature_flag, value, default_value) values ('y', 'true', 'false')$$,
  '42501', null, 'user cannot insert');
select throws_ok($$update public.feature_flags set value = 'true'$$, '42501', null, 'user cannot update');
select throws_ok($$delete from public.feature_flags$$, '42501', null, 'user cannot delete');
reset role;

-- service_role (Vercel functions): read only
select tests.as_service();
select throws_ok($$update public.feature_flags set value = 'true'$$, '42501', null, 'service_role cannot update');
select throws_ok($$insert into public.feature_flags (feature_flag, value, default_value) values ('y', 'true', 'false')$$,
  '42501', null, 'service_role cannot insert');
reset role;

select * from finish();
rollback;
