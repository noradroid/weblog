-- Upload lifecycle functions.
-- Service-role only: called by the Vercel functions with the service key.
-- User-callable: delete_post, delete_comment.

-- prepare_post: create a pending_upload post with its media rows and server-generated keys.
-- p_media: [{kind, mime_type, size_bytes, width, height, duration_seconds, file_name, file_hash}, ...]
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
  c_max_image constant bigint := 10 * 1024 * 1024;
  c_max_video constant bigint := 100 * 1024 * 1024;
  c_daily_limit constant integer := 100;
  v_post_id uuid := gen_random_uuid();
  v_count   integer;
  v_item    jsonb;
  v_idx     integer := 0;
  v_kind    text;
  v_mime    text;
  v_size    bigint;
  v_ext     text;
  v_media_id uuid;
  v_base    text;
  v_result  jsonb := '[]'::jsonb;
begin
  if p_type not in ('photo', 'video', 'carousel') then
    raise exception 'invalid post type: %', p_type using errcode = '22023';
  end if;

  if not exists (select 1 from public.user_profiles where id = p_user_id) then
    raise exception 'user has no profile' using errcode = '42501';
  end if;

  if (select count(*) from public.posts
       where user_id = p_user_id and created_at > now() - interval '24 hours') >= c_daily_limit then
    raise exception 'daily post limit reached' using errcode = '54000';
  end if;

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
    v_idx   := v_idx + 1;
    v_kind  := v_item ->> 'kind';
    v_mime  := v_item ->> 'mime_type';
    v_size  := (v_item ->> 'size_bytes')::bigint;

    if v_kind is null or v_kind not in ('image', 'video') then
      raise exception 'invalid media kind at position %', v_idx using errcode = '22023';
    end if;
    if p_type = 'photo' and v_kind <> 'image' then
      raise exception 'photo post needs an image' using errcode = '22023';
    end if;
    if p_type = 'video' and v_kind <> 'video' then
      raise exception 'video post needs a video' using errcode = '22023';
    end if;

    v_ext := case v_mime
      when 'image/jpeg'      then 'jpg'
      when 'image/png'       then 'png'
      when 'image/webp'      then 'webp'
      when 'video/mp4'       then 'mp4'
      when 'video/webm'      then 'webm'
      when 'video/quicktime' then 'mov'
    end;
    if v_ext is null then
      raise exception 'unsupported mime type: %', v_mime using errcode = '22023';
    end if;
    if split_part(v_mime, '/', 1) <> v_kind then
      raise exception 'mime type % does not match kind %', v_mime, v_kind using errcode = '22023';
    end if;

    if v_size is null or v_size <= 0
       or (v_kind = 'image' and v_size > c_max_image)
       or (v_kind = 'video' and v_size > c_max_video) then
      raise exception 'invalid size at position %', v_idx using errcode = '22023';
    end if;

    v_media_id := gen_random_uuid();
    v_base := 'u/' || p_user_id || '/' || v_post_id || '/' || v_media_id;

    insert into public.post_media (
      id, post_id, kind, object_key, preview_key, file_name, file_hash, mime_type,
      size_bytes, width, height, duration_seconds, sequence
    ) values (
      v_media_id, v_post_id, v_kind, v_base || '.' || v_ext, v_base || '_preview.webp',
      v_item ->> 'file_name', v_item ->> 'file_hash', v_mime, v_size,
      (v_item ->> 'width')::integer, (v_item ->> 'height')::integer,
      (v_item ->> 'duration_seconds')::numeric, v_idx
    );

    v_result := v_result || jsonb_build_object(
      'id', v_media_id,
      'sequence', v_idx,
      'kind', v_kind,
      'mime_type', v_mime,
      'object_key', v_base || '.' || v_ext,
      'preview_key', v_base || '_preview.webp'
    );
  end loop;

  return jsonb_build_object('post_id', v_post_id, 'media', v_result);
end;
$$;

-- finalize_post: the uploads are verified (R2 HEAD, done by the caller). Publish the post.
-- Safe to call twice.
create function public.finalize_post(p_user_id uuid, p_post_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  select status into v_status
    from public.posts
   where id = p_post_id and user_id = p_user_id and deleted_at is null
   for update;

  if not found then
    raise exception 'post not found' using errcode = 'P0002';
  end if;
  if v_status = 'posted' then
    return;
  end if;

  update public.post_media
     set uploaded_at = coalesce(uploaded_at, now())
   where post_id = p_post_id and deleted_at is null;

  update public.posts set status = 'posted' where id = p_post_id;
end;
$$;

-- cleanup_stale_drafts: soft-delete posts that never finished uploading.
-- Their media rows follow via trigger and get purged by the purge job.
create function public.cleanup_stale_drafts(p_older_than interval default interval '1 day')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.posts
     set deleted_at = now()
   where status = 'pending_upload'
     and deleted_at is null
     and created_at < now() - p_older_than;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- list_purgeable_media: media whose post was deleted more than p_grace ago and whose R2 objects still exist.
create function public.list_purgeable_media(
  p_grace interval default interval '7 days',
  p_limit integer default 500
)
returns table (id uuid, object_key text, preview_key text)
language sql
security definer
set search_path = ''
as $$
  select m.id, m.object_key, m.preview_key
    from public.post_media m
   where m.deleted_at is not null
     and m.deleted_at < now() - p_grace
     and m.purged_at is null
   order by m.deleted_at
   limit p_limit;
$$;

-- mark_media_purged: call after the R2 objects are removed.
create function public.mark_media_purged(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.post_media
     set purged_at = now()
   where id = any (p_ids) and purged_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- delete_post / delete_comment: owner-only soft delete.
create function public.delete_post(p_post_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.posts
     set deleted_at = now()
   where id = p_post_id and user_id = (select auth.uid()) and deleted_at is null;
  if not found then
    raise exception 'post not found' using errcode = 'P0002';
  end if;
end;
$$;

create function public.delete_comment(p_comment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.comments
     set deleted_at = now()
   where id = p_comment_id and user_id = (select auth.uid()) and deleted_at is null;
  if not found then
    raise exception 'comment not found' using errcode = 'P0002';
  end if;
end;
$$;

-- Execute permissions. Supabase grants execute on new functions to anon/authenticated by default.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.prepare_post(uuid, text, text, text, jsonb),
  public.finalize_post(uuid, uuid),
  public.cleanup_stale_drafts(interval),
  public.list_purgeable_media(interval, integer),
  public.mark_media_purged(uuid[])
to service_role;

grant execute on function
  public.delete_post(uuid),
  public.delete_comment(uuid),
  public.is_live_comment_on_post(uuid, uuid)  -- used by the comments insert policy
to authenticated;
