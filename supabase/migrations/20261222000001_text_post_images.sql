-- Text posts with images. A text post can carry 1 to 10 images, placed in its text: a paragraph
-- that is only ![caption](media:N) shows image N (its post_media.sequence) there. Text posts
-- without images are still a plain insert; with images they go through prepare_post like media
-- posts, which now takes 'text' and the post's text (p_content). Images only, no videos.

drop function public.prepare_post(uuid, text, text, text, jsonb, text);

create function public.prepare_post(
  p_user_id    uuid,
  p_type       text,
  p_title      text,
  p_caption    text,
  p_media      jsonb,
  p_visibility text default 'public',
  p_content    text default null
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
  if p_type not in ('photo', 'video', 'carousel', 'text') then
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
  if p_type = 'text' then
    if v_count not between 1 and 10 then
      raise exception 'text post needs 1 to 10 images' using errcode = '22023';
    end if;
    if exists (select 1 from jsonb_array_elements(p_media) e where e ->> 'kind' is distinct from 'image') then
      raise exception 'text post images must be images' using errcode = '22023';
    end if;
    if p_content is null or btrim(p_content) = '' then
      raise exception 'text post needs text' using errcode = '22023';
    end if;
  end if;

  insert into public.posts (id, user_id, type, status, title, caption, content, visibility)
  values (v_post_id, p_user_id, p_type, 'pending_upload', p_title,
          case when p_type = 'text' then null else p_caption end,
          case when p_type = 'text' then p_content end,
          coalesce(p_visibility, 'public'));

  for v_item in select * from jsonb_array_elements(p_media) loop
    v_idx := v_idx + 1;
    v_result := v_result || weblog.add_media_item(p_user_id, v_post_id, p_type, v_item, v_idx, null);
  end loop;

  return jsonb_build_object('post_id', v_post_id, 'media', v_result);
end;
$$;

revoke execute on function public.prepare_post(uuid, text, text, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.prepare_post(uuid, text, text, text, jsonb, text, text) to service_role;
