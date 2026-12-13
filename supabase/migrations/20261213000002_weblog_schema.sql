-- weblog schema: functions only the database itself calls (trigger functions, helpers, and steps
-- that other functions run). It is not exposed through the Supabase API, so nothing outside the
-- database can call these. public keeps the tables and the functions the API calls.
--
-- Limits come from per-environment database settings (weblog.*) instead of constants, so each
-- environment can set its own without a migration. Set them to match the app's env vars (README, "Limits"):
--
--   alter database postgres set weblog.daily_post_limit = '4';     -- DAILY_POST_LIMIT
--   alter database postgres set weblog.daily_upload_limit = '40';
--   alter database postgres set weblog.max_image_mb = '10';        -- VITE_MAX_IMAGE_MB
--   alter database postgres set weblog.max_video_mb = '50';        -- VITE_MAX_VIDEO_MB
--
-- New connections pick up a change. An unset or empty setting reads as the default.

create schema weblog;
-- Usage lets non-definer functions and check constraints (which run as the caller) find weblog
-- functions by name. Execute is still granted per function.
grant usage on schema weblog to anon, authenticated, service_role;
alter default privileges in schema weblog revoke execute on functions from public;

-- Moving keeps each function's grants, and triggers and check constraints follow it.
alter function public.set_updated_at() set schema weblog;
alter function public.user_profiles_lock_username() set schema weblog;
alter function public.user_blog_settings_set_updated_at() set schema weblog;
alter function public.feature_flags_set_updated_at() set schema weblog;
alter function public.posts_enforce_daily_limit() set schema weblog;
alter function public.posts_create_stats() set schema weblog;
alter function public.posts_sync_media_deleted() set schema weblog;
alter function public.posts_normalize_tags() set schema weblog;
alter function public.posts_sync_tags() set schema weblog;
alter function public.post_media_enforce_daily_limit() set schema weblog;
alter function public.normalize_tag(text) set schema weblog;
alter function public.is_valid_tag(text) set schema weblog;
alter function public.extract_hashtags(text) set schema weblog;
alter function public.add_media_item(uuid, uuid, text, jsonb, integer, uuid) set schema weblog;
alter function public.confirm_media(uuid, uuid) set schema weblog;
alter function public.finalize_post(uuid, uuid) set schema weblog;

create function weblog.app_setting_int(p_name text, p_default bigint)
returns bigint
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('weblog.' || p_name, true), '')::bigint, p_default);
$$;

revoke execute on function weblog.app_setting_int(text, bigint) from public, anon, authenticated;

-- Functions that call a moved function by name, recreated to use its new schema,
-- and the limit checks, which now read the settings.

create or replace function weblog.posts_enforce_daily_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_daily_limit constant integer := weblog.app_setting_int('daily_post_limit', 4);
begin
  perform pg_advisory_xact_lock(hashtext('posts_daily:' || new.user_id::text));
  if (select count(*) from public.posts
       where user_id = new.user_id
         and created_at >= date_trunc('day', now() at time zone 'Asia/Singapore') at time zone 'Asia/Singapore'
     ) >= c_daily_limit then
    raise exception 'daily post limit reached' using errcode = 'PT429';
  end if;
  return new;
end;
$$;

create or replace function weblog.is_valid_tag(p_tag text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_tag collate "und-x-icu" ~ '^(?:_|[^[:space:][:punct:][:cntrl:]$+<=>^`|~­͏؜ᅟᅠ឴឵᠎​‎‏‪-‮⁠-⁤⁦-⁯⠀ㅤ﻿ﾠ￹-￻\U0001BCA0-\U0001BCA3\U000E0000-\U000E007F]){1,30}$'
     and p_tag !~ '^[\u200C\u200D]|[\u200C\u200D]$|[\u200C\u200D]{2}'
     and p_tag = weblog.normalize_tag(p_tag);
$$;

create or replace function weblog.extract_hashtags(p_text text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(t.tag order by t.pos) filter (where weblog.is_valid_tag(t.tag)), '{}')
    from (
      select m[1] as tag, min(n) as pos
        from regexp_matches(
               lower(normalize(coalesce(p_text, ''), nfc) collate "und-x-icu") collate "und-x-icu",
               '(?<!(?:_|[^[:space:][:punct:][:cntrl:]$+<=>^`|~­͏؜ᅟᅠ឴឵᠎​‎‏‪-‮⁠-⁤⁦-⁯⠀ㅤ﻿ﾠ￹-￻\U0001BCA0-\U0001BCA3\U000E0000-\U000E007F])|[&/#])#((?:_|[^[:space:][:punct:][:cntrl:]$+<=>^`|~­͏؜ᅟᅠ឴឵᠎​‎‏‪-‮⁠-⁤⁦-⁯⠀ㅤ﻿ﾠ￹-￻\U0001BCA0-\U0001BCA3\U000E0000-\U000E007F]){1,30})(?!(?:_|[^[:space:][:punct:][:cntrl:]$+<=>^`|~­͏؜ᅟᅠ឴឵᠎​‎‏‪-‮⁠-⁤⁦-⁯⠀ㅤ﻿ﾠ￹-￻\U0001BCA0-\U0001BCA3\U000E0000-\U000E007F]))', 'g')
             with ordinality as r(m, n)
       group by m[1]
    ) t;
$$;

create or replace function weblog.posts_normalize_tags()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_tag  text;
  v_out  text[] := '{}';
begin
  foreach v_tag in array coalesce(new.tags, '{}') loop
    v_tag := weblog.normalize_tag(v_tag);
    if not weblog.is_valid_tag(v_tag) then
      raise exception 'invalid tag: %', v_tag using errcode = '22023';
    end if;
    if not v_tag = any (v_out) then
      v_out := v_out || v_tag;
    end if;
  end loop;
  if cardinality(v_out) > 10 then
    raise exception 'a post can have at most 10 tags' using errcode = '22023';
  end if;
  new.tags := v_out;
  return new;
end;
$$;

create or replace function weblog.posts_sync_tags()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_all text[];
begin
  select coalesce(array_agg(t order by pos), '{}') into v_all
    from (
      select t, min(pos) as pos
        from unnest(new.tags || weblog.extract_hashtags(new.title)
                    || weblog.extract_hashtags(new.content) || weblog.extract_hashtags(new.caption))
             with ordinality as u(t, pos)
       group by t
       order by min(pos)
       limit 10
    ) x;

  delete from public.post_tags where post_id = new.id and not (tag = any (v_all));
  insert into public.post_tags (post_id, tag)
    select new.id, t from unnest(v_all) as t
  on conflict do nothing;
  return null;
end;
$$;

create or replace function weblog.post_media_enforce_daily_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_daily_limit constant integer := weblog.app_setting_int('daily_upload_limit', 40);
  v_user_id uuid;
begin
  select user_id into v_user_id from public.posts where id = new.post_id;
  perform pg_advisory_xact_lock(hashtext('media_daily:' || v_user_id::text));
  if (select count(*)
        from public.post_media m
        join public.posts p on p.id = m.post_id
       where p.user_id = v_user_id
         and m.created_at >= date_trunc('day', now() at time zone 'Asia/Singapore') at time zone 'Asia/Singapore'
     ) >= c_daily_limit then
    raise exception 'daily upload limit reached' using errcode = 'PT429';
  end if;
  return new;
end;
$$;

create or replace function weblog.add_media_item(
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
  -- The media bucket's file_size_limit (storage_media_bucket migration) must stay at or above c_max_video.
  c_max_image constant bigint := weblog.app_setting_int('max_image_mb', 10) * 1024 * 1024;
  c_max_video constant bigint := weblog.app_setting_int('max_video_mb', 50) * 1024 * 1024;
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

create or replace function public.prepare_post(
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
    v_result := v_result || weblog.add_media_item(p_user_id, v_post_id, p_type, v_item, v_idx, null);
  end loop;

  return jsonb_build_object('post_id', v_post_id, 'media', v_result);
end;
$$;

create or replace function public.replace_media(p_user_id uuid, p_media_id uuid, p_item jsonb)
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

  return weblog.add_media_item(p_user_id, v_post_id, v_type, p_item, v_seq, p_media_id);
end;
$$;

create or replace function public.verify_media(
  p_user_id   uuid,
  p_post_id   uuid,
  p_media_ids uuid[],
  p_finalize  boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_window      constant interval := interval '1 hour';
  c_max_preview constant bigint := 2 * 1024 * 1024;
  v_result    jsonb;
  v_finalized boolean := false;
begin
  if (p_post_id is null) = (p_media_ids is null) then
    raise exception 'give a post or media ids, not both' using errcode = '22023';
  end if;

  if p_post_id is not null then
    perform 1 from public.posts
     where id = p_post_id and user_id = p_user_id and deleted_at is null
       for update;
    if not found then
      raise exception 'post not found' using errcode = 'PT404';
    end if;
  elsif (select count(*) from public.post_media m join public.posts p on p.id = m.post_id
          where m.id = any(p_media_ids) and p.user_id = p_user_id
            and p.deleted_at is null and m.deleted_at is null)
        < (select count(distinct x) from unnest(p_media_ids) x) then
    raise exception 'media not found' using errcode = 'PT404';
  end if;

  with pending as (
    select m.id, m.sequence, m.object_key, m.preview_key, m.mime_type, m.size_bytes, m.upload_signed_at
      from public.post_media m
      join public.posts p on p.id = m.post_id
     where p.user_id = p_user_id and p.deleted_at is null
       and m.deleted_at is null and m.uploaded_at is null
       and (m.post_id = p_post_id or m.id = any(p_media_ids))
  ), checked as (
    select pd.id, pd.sequence, pd.object_key, pd.preview_key,
      case
        when f.id is null or pv.id is null then 'not_uploaded'
        when greatest(f.created_at, pv.created_at) > pd.upload_signed_at + c_window then 'upload_expired'
        when coalesce((f.metadata ->> 'size')::bigint, -1) <> pd.size_bytes
          or lower(trim(split_part(coalesce(f.metadata ->> 'mimetype', ''), ';', 1))) <> pd.mime_type
          or lower(trim(split_part(coalesce(pv.metadata ->> 'mimetype', ''), ';', 1))) not in ('image/webp', 'image/jpeg')
          or coalesce((pv.metadata ->> 'size')::bigint, c_max_preview + 1) > c_max_preview then 'upload_mismatch'
      end as problem
      from pending pd
      left join storage.objects f  on f.bucket_id  = 'media' and f.name  = pd.object_key
      left join storage.objects pv on pv.bucket_id = 'media' and pv.name = pd.preview_key
  ), marked as (
    update public.post_media m
       set uploaded_at = now()
      from checked c
     where c.id = m.id and c.problem is null
    returning m.id, m.sequence
  )
  select jsonb_build_object(
    'confirmed', coalesce((select jsonb_agg(id order by sequence) from marked), '[]'::jsonb),
    'missing',   coalesce((select jsonb_agg(id order by sequence) from checked where problem = 'not_uploaded'), '[]'::jsonb),
    'rejected',  coalesce((select jsonb_agg(jsonb_build_object('id', id, 'reason', problem, 'object_key', object_key, 'preview_key', preview_key) order by sequence)
                             from checked where problem in ('upload_expired', 'upload_mismatch')), '[]'::jsonb)
  ) into v_result;

  if p_finalize and p_post_id is not null
     and v_result -> 'missing' = '[]'::jsonb and v_result -> 'rejected' = '[]'::jsonb then
    perform weblog.finalize_post(p_user_id, p_post_id);
    v_finalized := true;
  end if;

  return v_result || jsonb_build_object('finalized', v_finalized);
end;
$$;
