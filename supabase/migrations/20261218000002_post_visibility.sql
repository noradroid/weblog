-- Post visibility. Where a post shows:
--   public    feed, tag pages, the author's blog, its link
--   friends   as public, but only for the author's friends (user_friends); for everyone else
--             it doesn't exist. Unfollowing ends the friendship, and with it access.
--   profile   the author's blog and its link (hidden from the feed and tag pages)
--   unlisted  its link only
--   private   the author only
-- The author always sees all of their posts.
--
-- Feed, tag and blog queries filter on visibility; that part is presentation. What keeps
-- friends, unlisted and private posts from being listed is RLS. A non-friend can't read a
-- friends post at all. For an unlisted post, a non-author can read it only in a request that names
-- it in the x-post-id header (PostgREST exposes request headers to SQL), so knowing the id is
-- what opens it, as with an unlisted video. Media, stats, tags and comments are read through
-- a check that the caller can see the post, so they follow; requests about one post (the post
-- page, its comments, likes and comments on it) send the header.
--
-- Changing visibility is a plain update by the author. updated_at doesn't move (it follows
-- title, content and caption only), so the post doesn't show "edited".
--
-- Media files stay in the public bucket: no listing shows a hidden post's files, but anyone
-- who already has a file's URL can still open it.

alter table public.posts add column visibility text not null default 'public';
alter table public.posts add constraint posts_visibility_valid
  check (visibility in ('public', 'friends', 'profile', 'unlisted', 'private'));

comment on column public.posts.visibility is
  'public | friends (the author''s friends only, shown to them like public) | profile (not in feed or tag pages) | unlisted (link only) | private (author only)';

drop policy posts_select on public.posts;
create policy posts_select on public.posts
  for select to anon, authenticated
  using (
    deleted_at is null
    and (
      user_id = (select auth.uid())
      or (status = 'posted' and (
        visibility in ('public', 'profile')
        or (visibility = 'unlisted'
            and id::text = (select nullif(current_setting('request.headers', true), '')::json ->> 'x-post-id'))
        or (visibility = 'friends'
            and exists (select 1 from public.user_friends f
                         where f.user_id = (select auth.uid()) and f.friend_id = posts.user_id))
      ))
    )
  );

-- The feed reads public and friends posts (RLS drops the friends posts that aren't yours to see).
drop index public.posts_feed_idx;
create index posts_feed_idx on public.posts (created_at desc, id desc)
  where deleted_at is null and status = 'posted' and visibility in ('public', 'friends');

grant insert (visibility) on public.posts to authenticated;
grant update (visibility) on public.posts to authenticated;

-- prepare_post gains p_visibility. Changing the arguments means a new function, so grants are redone.
drop function public.prepare_post(uuid, text, text, text, jsonb);

create function public.prepare_post(
  p_user_id uuid,
  p_type    text,
  p_title   text,
  p_caption text,
  p_media   jsonb,
  p_visibility text default 'public'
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

  insert into public.posts (id, user_id, type, status, title, caption, visibility)
  values (v_post_id, p_user_id, p_type, 'pending_upload', p_title, p_caption, coalesce(p_visibility, 'public'));

  for v_item in select * from jsonb_array_elements(p_media) loop
    v_idx := v_idx + 1;
    v_result := v_result || weblog.add_media_item(p_user_id, v_post_id, p_type, v_item, v_idx, null);
  end loop;

  return jsonb_build_object('post_id', v_post_id, 'media', v_result);
end;
$$;

revoke execute on function public.prepare_post(uuid, text, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.prepare_post(uuid, text, text, text, jsonb, text) to service_role;

-- "edited" means the words changed. The trigger used to fire whenever title, content or caption
-- was in an update, even with the same values (the post editor sends all of them, so a
-- visibility-only save would have marked the post edited).
drop trigger posts_set_updated_at on public.posts;
create trigger posts_set_updated_at
  before update of title, content, caption on public.posts
  for each row
  when (old.title is distinct from new.title
        or old.content is distinct from new.content
        or old.caption is distinct from new.caption)
  execute function weblog.set_updated_at();
