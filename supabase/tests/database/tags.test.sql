-- Friends, tags, tag subscriptions
begin;
select plan(54);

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

-- friends: mutual follows
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'follows')$$, 'alice follows bobby');
select is((select count(*)::int from public.user_friends), 0, 'a one-way follow is not a friendship');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'follows')$$, 'bobby follows back');
select is((select count(*)::int from public.user_friends where user_id = '00000000-0000-0000-0000-000000000001' and friend_id = '00000000-0000-0000-0000-000000000002'), 1, 'alice sees bobby as a friend');
select is((select count(*)::int from public.user_friends where user_id = '00000000-0000-0000-0000-000000000002' and friend_id = '00000000-0000-0000-0000-000000000001'), 1, 'bobby sees alice as a friend');
select tests.reset();
select is((select friends_since from public.user_friends where user_id = '00000000-0000-0000-0000-000000000001'),
          (select max(created_at) from public.user_connections), 'friends_since is the later of the two follows');
insert into public.user_connections (user_a_id, user_b_id, relationship) values ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'mutes'), ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'follows');
select is((select count(*)::int from public.user_friends where user_id = '00000000-0000-0000-0000-000000000001'), 1, 'a different relationship back is not a friendship');
select tests.as_anon();
select is((select count(*)::int from public.user_friends), 2, 'friend lists are public like follows');
select tests.act_as('00000000-0000-0000-0000-000000000002');
select lives_ok($$delete from public.user_connections where user_a_id = '00000000-0000-0000-0000-000000000002' and user_b_id = '00000000-0000-0000-0000-000000000001'$$, 'bobby unfollows');
select is((select count(*)::int from public.user_friends where user_id = '00000000-0000-0000-0000-000000000001'), 0, 'unfollowing ends the friendship');
select tests.reset();

-- hashtags in text become tags
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$insert into public.posts (user_id, type, status, content) values
  ('00000000-0000-0000-0000-000000000001', 'text', 'posted', 'Learning #Rust today, see #rust_lang and #rust again. Not tags: a#b, example.com/#anchor, &#39; and ## heading')$$,
  'text post with hashtags');
select tests.reset();
create temp table tp (k text, id uuid) on commit drop;
grant all on tp to anon, authenticated, service_role;
insert into tp select 'a', id from public.posts where content like 'Learning%';
select tests.act_as('00000000-0000-0000-0000-000000000001');
select is((select array_agg(tag order by tag) from public.post_tags where post_id = (select id from tp where k = 'a')),
  array['rust', 'rust_lang'], 'hashtags become lowercase tags, once each, and lookalikes are ignored');
select is((select tags from public.posts where id = (select id from tp where k = 'a')), '{}'::text[], 'hashtags do not land in the hand-added tags column');

-- hand-added tags
select lives_ok($$insert into public.posts (user_id, type, status, content, tags) values
  ('00000000-0000-0000-0000-000000000001', 'text', 'posted', 'Morning #kopi', array[' #Coffee', 'kopi', 'COFFEE'])$$,
  'text post with hand-added tags');
select tests.reset();
insert into tp select 'b', id from public.posts where content like 'Morning%';
select tests.act_as('00000000-0000-0000-0000-000000000001');
select is((select tags from public.posts where id = (select id from tp where k = 'b')), array['coffee', 'kopi'], 'hand-added tags are cleaned and deduplicated');
select is((select array_agg(tag order by tag) from public.post_tags where post_id = (select id from tp where k = 'b')), array['coffee', 'kopi'], 'hand-added and hashtag tags merge');
select throws_ok($$insert into public.posts (user_id, type, status, content, tags) values ('00000000-0000-0000-0000-000000000001', 'text', 'posted', 'x', array['two words'])$$,
  '22023', 'invalid tag: two words', 'a tag with a space is rejected');
select throws_ok($$insert into public.posts (user_id, type, status, content, tags) values ('00000000-0000-0000-0000-000000000001', 'text', 'posted', 'x', array['a','b','c','d','e','f','g','h','i','j','k'])$$,
  '22023', 'a post can have at most 10 tags', 'more than 10 hand-added tags is rejected');

-- editing keeps post_tags in sync
select lives_ok($$update public.posts set content = 'Morning, no hashtags now' where id = (select id from tp where k = 'b')$$, 'edit removes the hashtag');
select is((select array_agg(tag order by tag) from public.post_tags where post_id = (select id from tp where k = 'b')), array['coffee', 'kopi'], 'a hashtag that is also hand-added stays');
select lives_ok($$update public.posts set tags = array['tea'] where id = (select id from tp where k = 'b')$$, 'author replaces the hand-added tags');
select is((select array_agg(tag order by tag) from public.post_tags where post_id = (select id from tp where k = 'b')), array['tea'], 'old tags are removed');
select tests.reset();

-- at most 10 tags in total, hand-added first
update public.posts set tags = array['first'], content = '#t1 #t2 #t3 #t4 #t5 #t6 #t7 #t8 #t9 #t10 #t11' where id = (select id from tp where k = 'a');
select is((select count(*)::int from public.post_tags where post_id = (select id from tp where k = 'a')), 10, 'a post keeps at most 10 tags');
select ok((select bool_or(tag = 'first') and not bool_or(tag in ('t10', 't11')) from public.post_tags where post_id = (select id from tp where k = 'a')),
  'hand-added tags win, then hashtags in order');

-- media posts take tags through prepare_post, captions add hashtags
select tests.as_service();
select lives_ok($$select public.prepare_post('00000000-0000-0000-0000-000000000002', 'photo', null, 'Rain again #monsoon', '[{"kind":"image","mime_type":"image/jpeg","size_bytes":1000}]'::jsonb, array['weather'])$$,
  'prepare_post takes tags');
select tests.reset();
select is((select array_agg(pt.tag order by pt.tag) from public.post_tags pt join public.posts p on p.id = pt.post_id where p.user_id = '00000000-0000-0000-0000-000000000002'),
  array['monsoon', 'weather'], 'media post gets hand-added and caption tags');

-- visibility follows the post
select tests.act_as('00000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.post_tags pt join public.posts p on p.id = pt.post_id where p.user_id = '00000000-0000-0000-0000-000000000002'), 0, 'tags of a pending post are hidden from others');
select is((select count(*)::int from public.posts p where exists (select 1 from public.post_tags t where t.post_id = p.id and t.tag = 'tea')), 1, 'posts can be listed by tag');
select throws_ok($$insert into public.post_tags (post_id, tag) values ((select id from tp where k = 'b'), 'spam')$$, '42501', null, 'clients cannot write post_tags');
select tests.as_anon();
select is((select count(*)::int from public.post_tags where tag = 'tea'), 1, 'anon can read tags of posted posts');
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$select public.delete_post((select id from tp where k = 'b'))$$, 'author deletes the tagged post');
select tests.as_anon();
select is((select count(*)::int from public.post_tags where tag = 'tea'), 0, 'tags of a deleted post are hidden');
select tests.reset();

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

-- tags in any script
select tests.act_as('00000000-0000-0000-0000-000000000001');
select lives_ok($$insert into public.posts (user_id, type, status, content, tags) values
  ('00000000-0000-0000-0000-000000000001', 'text', 'posted', '早上好 #咖啡，今天 #CAFÉ #東京_2026 #हिन्दी. Stop at punctuation #über!', array['Ελλάδα', '#Straße'])$$,
  'post with tags in several scripts');
select tests.reset();
select is((select array_agg(tag order by tag) from public.post_tags pt join public.posts p on p.id = pt.post_id where p.content like '早上好%'),
  (select array_agg(t order by t) from unnest(array['咖啡', 'café', '東京_2026', 'हिन्दी', 'über', 'ελλάδα', 'straße']) t),
  'non-ASCII hashtags and hand-added tags work, lowercased, stopping at punctuation');
select ok(public.is_valid_tag(public.normalize_tag('Cafe' || chr(769))) and public.normalize_tag('Cafe' || chr(769)) = 'café', 'decomposed accents are stored as NFC');
select ok(not public.is_valid_tag('a$b') and not public.is_valid_tag('a.b') and not public.is_valid_tag('a b') and not public.is_valid_tag('Café'),
  'symbols, punctuation, spaces and uppercase are not valid tags');
select ok(public.is_valid_tag(repeat('字', 30)) and not public.is_valid_tag(repeat('字', 31)), 'the 30 character limit counts characters, not bytes');
select tests.act_as('00000000-0000-0000-0000-000000000003');
select lives_ok($$insert into public.user_tag_subscriptions (user_id, tag) values ('00000000-0000-0000-0000-000000000003', '咖啡')$$, 'subscribe to a non-ASCII tag');
select tests.reset();

-- spaces of every width and invisible characters
select ok(not bool_or(public.is_valid_tag('a' || chr(cp) || 'b')),
  'no space of any width is allowed in a tag')
  from unnest(array[x'0020', x'00A0', x'2002', x'2009', x'200A', x'202F', x'205F', x'3000']::int[]) as cp;
select ok(not bool_or(public.is_valid_tag('a' || chr(cp) || 'b')),
  'zero-width and other invisible characters are not allowed in a tag')
  from unnest(array[x'200B', x'2060', x'FEFF', x'00AD', x'200E', x'202E', x'2066', x'3164', x'FFA0', x'115F', x'2800', x'180E', x'E0041']::int[]) as cp;
select ok(public.is_valid_tag('👨' || chr(x'200D'::int) || '👩') and public.is_valid_tag('می' || chr(x'200C'::int) || 'خواهم'),
  'zero-width joiner and non-joiner are allowed inside a tag');
select ok(not public.is_valid_tag(chr(x'200D'::int) || 'a') and not public.is_valid_tag('a' || chr(x'200C'::int))
  and not public.is_valid_tag('a' || chr(x'200D'::int) || chr(x'200D'::int) || 'b'),
  'but not at the start or end, or twice in a row');
select is(public.extract_hashtags('#ab' || chr(x'200B'::int) || 'cd #x' || chr(x'3000'::int) || 'y'), array['ab', 'x'],
  'an invisible character or full-width space ends a hashtag');
select is(public.normalize_tag(chr(x'3000'::int) || '#Tag' || chr(x'00A0'::int)), 'tag', 'hand-added tags are trimmed of any whitespace');

select * from finish();
rollback;
