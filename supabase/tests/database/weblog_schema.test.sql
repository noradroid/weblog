-- weblog schema: internal functions live there, the API can't call them, limits read weblog.* settings
begin;
select plan(8);

select has_schema('weblog', 'weblog schema exists');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('add_media_item', 'confirm_media', 'finalize_post', 'normalize_tag',
      'is_valid_tag', 'extract_hashtags', 'set_updated_at', 'posts_enforce_daily_limit', 'post_media_enforce_daily_limit')),
  0, 'internal functions are no longer in public');
select is(weblog.app_setting_int('daily_post_limit', 4), 4::bigint, 'an unset setting reads as the default');
select set_config('weblog.daily_post_limit', '7', true);
select is(weblog.app_setting_int('daily_post_limit', 4), 7::bigint, 'a set setting is read');
select set_config('weblog.daily_post_limit', '', true);
select is(weblog.app_setting_int('daily_post_limit', 4), 4::bigint, 'an empty setting reads as the default');

set local role anon;
select throws_ok($$select weblog.app_setting_int('daily_post_limit', 4)$$, '42501', null, 'anon cannot call app_setting_int');
select throws_ok($$select weblog.add_media_item(gen_random_uuid(), gen_random_uuid(), 'photo', '{}'::jsonb, 1, null)$$,
  '42501', null, 'anon cannot call add_media_item');
select ok(weblog.is_valid_tag('tag'), 'anon can still run the tag check used by constraints');
reset role;

select * from finish();
rollback;
