-- Upload lifecycle functions.
-- Service-role only: called by the Vercel functions with the service key.
-- User-callable: delete_post.

-- add_media_item: validate one media item and insert its row with server-generated keys.
-- Used by prepare_post (new posts) and replace_media (swapping a file in a posted post).
create function public.add_media_item(
  p_user_id  uuid,
  p_post_id  uuid,
  p_post_type text,
  p_item     jsonb,
  p_sequence integer,
  p_replaces uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Keep in step with the media bucket (storage_media_bucket migration): file_size_limit = c_max_video, same mime types.
  c_max_image constant bigint := 10 * 1024 * 1024;
  c_max_video constant bigint := 50 * 1024 * 1024;
  v_kind     text := p_item ->> 'kind';
  v_mime     text := p_item ->> 'mime_type';
  v_size     bigint := (p_item ->> 'size_bytes')::bigint;
  v_ext      text;
  v_media_id uuid := gen_random_uuid();
  v_base     text;
begin
  if v_kind is null or v_kind not in ('image', 'video') then
    raise exception 'invalid media kind at position %', p_sequence using errcode = '22023';
  end if;
  if p_post_type = 'photo' and v_kind <> 'image' then
    raise exception 'photo post needs an image' using errcode = '22023';
  end if;
  if p_post_type = 'video' and v_kind <> 'video' then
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
    raise exception 'invalid size at position %', p_sequence using errcode = '22023';
  end if;

  v_base := 'u/' || p_user_id || '/' || p_post_id || '/' || v_media_id;

  insert into public.post_media (
    id, post_id, kind, object_key, preview_key, file_name, file_hash, mime_type,
    size_bytes, width, height, duration_seconds, sequence, replaces_media_id
  ) values (
    v_media_id, p_post_id, v_kind, v_base || '.' || v_ext, v_base || '_preview.webp',
    p_item ->> 'file_name', p_item ->> 'file_hash', v_mime, v_size,
    (p_item ->> 'width')::integer, (p_item ->> 'height')::integer,
    (p_item ->> 'duration_seconds')::numeric, p_sequence, p_replaces
  );

  return jsonb_build_object(
    'id', v_media_id,
    'sequence', p_sequence,
    'kind', v_kind,
    'mime_type', v_mime,
    'object_key', v_base || '.' || v_ext,
    'preview_key', v_base || '_preview.webp'
  );
end;
$$;

-- prepare_post: create a pending_upload post with its media rows and server-generated keys.
-- p_media: [{kind, mime_type, size_bytes, width, height, duration_seconds, file_name, file_hash}, ...]
create function public.prepare_post(
  p_user_id uuid,
  p_type    text,
  p_title   text,
  p_caption text,
  p_media   jsonb,
  p_tags    text[] default '{}'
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

  insert into public.posts (id, user_id, type, status, title, caption, tags)
  values (v_post_id, p_user_id, p_type, 'pending_upload', p_title, p_caption, coalesce(p_tags, '{}'));

  for v_item in select * from jsonb_array_elements(p_media) loop
    v_idx := v_idx + 1;
    v_result := v_result || public.add_media_item(p_user_id, v_post_id, p_type, v_item, v_idx, null);
  end loop;

  return jsonb_build_object('post_id', v_post_id, 'media', v_result);
end;
$$;

-- confirm_media: mark one media item as uploaded. The caller has already verified the object
-- (storage object info: size and content type). Called per item as each upload completes, so a retry only needs the
-- items that are still missing. Safe to call twice.
create function public.confirm_media(p_user_id uuid, p_media_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post_id uuid;
begin
  select m.post_id into v_post_id
    from public.post_media m
    join public.posts p on p.id = m.post_id
   where m.id = p_media_id and p.user_id = p_user_id
     and p.deleted_at is null and m.deleted_at is null;

  if not found then
    raise exception 'media not found' using errcode = 'PT404';
  end if;

  update public.post_media set uploaded_at = coalesce(uploaded_at, now()) where id = p_media_id;
end;
$$;

-- finalize_post: publish the post once every media item has been confirmed.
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
    raise exception 'post not found' using errcode = 'PT404';
  end if;
  if v_status = 'posted' then
    return;
  end if;

  if exists (select 1 from public.post_media
              where post_id = p_post_id and deleted_at is null and uploaded_at is null) then
    raise exception 'media not uploaded' using errcode = 'PT409';
  end if;

  update public.posts set status = 'posted' where id = p_post_id;
end;
$$;

-- replace_media: swap one file of a posted post for another. Creates a hidden pending row in the
-- same slot and returns its key. The old file stays live until commit_post_media.
-- A second swap of the same slot discards the previous pending one.
create function public.replace_media(p_user_id uuid, p_media_id uuid, p_item jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_post_id uuid;
  v_type    text;
  v_seq     smallint;
begin
  select m.post_id, p.type, m.sequence into v_post_id, v_type, v_seq
    from public.post_media m
    join public.posts p on p.id = m.post_id
   where m.id = p_media_id and p.user_id = p_user_id and p.status = 'posted'
     and p.deleted_at is null and m.deleted_at is null and m.replaces_media_id is null
   for update of p;

  if not found then
    raise exception 'media not found' using errcode = 'PT404';
  end if;

  update public.post_media set deleted_at = now()
   where replaces_media_id = p_media_id and deleted_at is null;

  return public.add_media_item(p_user_id, v_post_id, v_type, p_item, v_seq, p_media_id);
end;
$$;

-- commit_post_media: called when the user submits the post edit. Every pending replacement must be
-- confirmed. The old files are soft-deleted and returned, so the caller can remove them from the
-- bucket right away and call mark_media_purged. The purge job picks up anything missed.
-- Safe to call twice.
create function public.commit_post_media(p_user_id uuid, p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_replaced jsonb;
begin
  perform 1 from public.posts
   where id = p_post_id and user_id = p_user_id and deleted_at is null
   for update;
  if not found then
    raise exception 'post not found' using errcode = 'PT404';
  end if;

  if exists (select 1 from public.post_media
              where post_id = p_post_id and replaces_media_id is not null
                and deleted_at is null and uploaded_at is null) then
    raise exception 'media not uploaded' using errcode = 'PT409';
  end if;

  with swapped as (
    update public.post_media old
       set deleted_at = now()
      from public.post_media new
     where new.post_id = p_post_id and new.replaces_media_id = old.id
       and new.deleted_at is null
    returning old.id, old.object_key, old.preview_key
  ), cleared as (
    update public.post_media
       set replaces_media_id = null
     where post_id = p_post_id and replaces_media_id is not null and deleted_at is null
    returning id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'object_key', s.object_key, 'preview_key', s.preview_key)), '[]'::jsonb)
    into v_replaced
    from swapped s;

  return v_replaced;
end;
$$;

-- discard_pending_post: the user abandons a post that never finished uploading. Soft-deletes the post
-- (the trigger flags its media deleted) and returns every file not yet removed from the bucket, so the
-- caller deletes the objects right away and then calls mark_media_purged. Safe to call twice: it keeps
-- returning the files until they are marked purged.
create function public.discard_pending_post(p_user_id uuid, p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.posts
   where id = p_post_id and user_id = p_user_id and status = 'pending_upload'
   for update;
  if not found then
    raise exception 'post not found' using errcode = 'PT404';
  end if;

  update public.posts set deleted_at = now() where id = p_post_id and deleted_at is null;

  return coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id, 'object_key', m.object_key, 'preview_key', m.preview_key) order by m.sequence)
      from public.post_media m
     where m.post_id = p_post_id and m.purged_at is null
  ), '[]'::jsonb);
end;
$$;

-- delete_media_post: the owner deletes a post of any type and status. Soft-deletes it (the trigger flags
-- its media deleted) and returns every file not yet removed from the bucket, so the caller deletes the
-- objects right away and calls mark_media_purged. Safe to call twice, like discard_pending_post.
-- The browser's delete_post does the same without the files; the cleanup cron removes those.
create function public.delete_media_post(p_user_id uuid, p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.posts
   where id = p_post_id and user_id = p_user_id
   for update;
  if not found then
    raise exception 'post not found' using errcode = 'PT404';
  end if;

  update public.posts set deleted_at = now() where id = p_post_id and deleted_at is null;

  return coalesce((
    select jsonb_agg(jsonb_build_object('id', m.id, 'object_key', m.object_key, 'preview_key', m.preview_key) order by m.sequence)
      from public.post_media m
     where m.post_id = p_post_id and m.deleted_at is not null and m.purged_at is null
  ), '[]'::jsonb);
end;
$$;

-- cleanup_stale_drafts: soft-delete posts that never finished uploading, and abandoned file swaps.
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

  -- Swapped-in files whose post edit was never committed.
  update public.post_media
     set deleted_at = now()
   where replaces_media_id is not null and deleted_at is null
     and created_at < now() - p_older_than;

  return v_count;
end;
$$;

-- list_purgeable_media: deleted media whose files are still in the media bucket. No grace period by
-- default: a deleted post's files go at the next run.
create function public.list_purgeable_media(
  p_grace interval default interval '0 seconds',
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

-- mark_media_purged: call after the files are removed from the media bucket.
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

-- delete_post: owner-only soft delete.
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
    raise exception 'post not found' using errcode = 'PT404';
  end if;
end;
$$;

-- Execute permissions. Supabase grants execute on new functions to anon/authenticated by default.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.prepare_post(uuid, text, text, text, jsonb, text[]),
  public.confirm_media(uuid, uuid),
  public.replace_media(uuid, uuid, jsonb),
  public.commit_post_media(uuid, uuid),
  public.discard_pending_post(uuid, uuid),
  public.delete_media_post(uuid, uuid),
  public.finalize_post(uuid, uuid),
  public.cleanup_stale_drafts(interval),
  public.list_purgeable_media(interval, integer),
  public.mark_media_purged(uuid[])
to service_role;

grant execute on function public.delete_post(uuid) to authenticated;

-- Pure helpers used by the tag check constraints and triggers, which run as the caller.
grant execute on function
  public.normalize_tag(text),
  public.is_valid_tag(text)
to anon, authenticated, service_role;
