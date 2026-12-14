-- Tags come only from the #words in a post's title, content and caption: no more hand-added tags.
-- Drops posts.tags and its trigger, rebuilds post_tags from the text, and removes p_tags from prepare_post.

-- A post's tags: #words from title, then content, then caption. Once each, first 10 kept.
create function weblog.post_hashtags(p_title text, p_content text, p_caption text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(t order by pos), '{}')
    from (
      select t, min(pos) as pos
        from unnest(weblog.extract_hashtags(p_title) || weblog.extract_hashtags(p_content)
                    || weblog.extract_hashtags(p_caption)) with ordinality as u(t, pos)
       group by t
       order by min(pos)
       limit 10
    ) x;
$$;

revoke execute on function weblog.post_hashtags(text, text, text) from public, anon, authenticated;

drop trigger posts_normalize_tags on public.posts;
drop function weblog.posts_normalize_tags();
drop trigger posts_sync_tags on public.posts;

create or replace function weblog.posts_sync_tags()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_all text[] := weblog.post_hashtags(new.title, new.content, new.caption);
begin
  delete from public.post_tags where post_id = new.id and not (tag = any (v_all));
  insert into public.post_tags (post_id, tag)
    select new.id, t from unnest(v_all) as t
  on conflict do nothing;
  return null;
end;
$$;

create trigger posts_sync_tags
  after insert or update of title, content, caption on public.posts
  for each row execute function weblog.posts_sync_tags();

-- prepare_post without p_tags. Changing the arguments means a new function, so grants are redone.
drop function public.prepare_post(uuid, text, text, text, jsonb, text[]);

create function public.prepare_post(
  p_user_id uuid,
  p_type    text,
  p_title   text,
  p_caption text,
  p_media   jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post_id uuid := gen_random_uuid();
  v_count   integer;
  v_item    jsonb;
  v_idx     integer := 0;
  v_result  jsonb := '[]'::jsonb;
begin
  if p_type not in ('photo', 'video', 'carousel') then
    raise exception 'invalid post type: %', p_type using errcode = '22023';
  end if;

  if not exists (select 1 from public.user_profiles where id = p_user_id) then
    raise exception 'user has no profile' using errcode = '42501';
  end if;

  -- The daily post limit is enforced by a trigger on public.posts.

  if p_media is null or jsonb_typeof(p_media) <> 'array' then
    raise exception 'media must be an array' using errcode = '22023';
  end if;
  v_count := jsonb_array_length(p_media);

  if p_type in ('photo', 'video') and v_count <> 1 then
    raise exception '% post needs exactly 1 media item', p_type using errcode = '22023';
  end if;
  if p_type = 'carousel' and v_count not between 2 and 10 then
    raise exception 'carousel needs 2 to 10 media items' using errcode = '22023';
  end if;

  insert into public.posts (id, user_id, type, status, title, caption)
  values (v_post_id, p_user_id, p_type, 'pending_upload', p_title, p_caption);

  for v_item in select * from jsonb_array_elements(p_media) loop
    v_idx := v_idx + 1;
    v_result := v_result || weblog.add_media_item(p_user_id, v_post_id, p_type, v_item, v_idx, null);
  end loop;

  return jsonb_build_object('post_id', v_post_id, 'media', v_result);
end;
$$;

revoke execute on function public.prepare_post(uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.prepare_post(uuid, text, text, text, jsonb) to service_role;

-- Column grants on tags go with the column.
alter table public.posts drop column tags;

-- Existing posts: drop hand-added tags that are not written in the text,
delete from public.post_tags pt
 using public.posts p
 where p.id = pt.post_id
   and not (pt.tag = any (weblog.post_hashtags(p.title, p.content, p.caption)));
-- and add #words that hand-added tags had pushed past the 10 cap.
insert into public.post_tags (post_id, tag)
  select p.id, t
    from public.posts p
   cross join unnest(weblog.post_hashtags(p.title, p.content, p.caption)) as t
on conflict do nothing;
