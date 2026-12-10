-- posts, post_media, post_stats.
-- type / status / kind are plain text. Allowed values are validated in code
-- (and in the prepare_post function), not by enums or CHECK lists.
--   posts.type    : text | photo | video | carousel
--   posts.status  : pending_upload | posted
--   post_media.kind : image | video

create table public.posts (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.user_profiles (id),
  type       text not null,
  status     text not null default 'pending_upload',
  title      text,
  content    text,   -- text posts
  caption    text,   -- photo / video / carousel description
  tags       text[] not null default '{}',  -- tags the author added by hand; #words in the text are added on top
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,

  constraint posts_title_len   check (char_length(title)   <= 200),
  constraint posts_content_len check (char_length(content) <= 10000),
  constraint posts_caption_len check (char_length(caption) <= 2000)
);

-- Feed: newest posted, not deleted.
create index posts_feed_idx on public.posts (created_at desc, id desc)
  where deleted_at is null and status = 'posted';
-- Profile page / "my posts" (includes the author's own pending posts).
create index posts_user_idx on public.posts (user_id, created_at desc)
  where deleted_at is null;
-- Stale draft cleanup.
create index posts_pending_idx on public.posts (created_at)
  where status = 'pending_upload' and deleted_at is null;

create table public.post_media (
  id               uuid primary key default gen_random_uuid(),
  post_id          uuid not null references public.posts (id),
  kind             text not null,
  object_key       text not null,
  preview_key      text not null,   -- 640px WebP preview, always present
  file_name        text,
  file_hash        text,
  mime_type        text not null,
  size_bytes       bigint not null,
  width            integer,
  height           integer,
  duration_seconds numeric,
  sequence         smallint not null,
  created_at       timestamptz not null default now(),
  upload_signed_at timestamptz not null default now(),  -- last upload URL made for this row; confirm refuses files uploaded more than 1 hour later
  uploaded_at      timestamptz,     -- null = still uploading
  deleted_at       timestamptz,
  purged_at        timestamptz,     -- files removed from the media bucket
  replaces_media_id uuid references public.post_media (id),  -- set while a swapped-in file waits for the post edit to be committed

  constraint post_media_object_key_key  unique (object_key),
  constraint post_media_preview_key_key unique (preview_key),
  constraint post_media_sequence_range check (sequence between 1 and 10),
  constraint post_media_size_positive check (size_bytes > 0)
);

-- One live file per slot. A pending replacement shares its slot with the file it replaces until commit.
create unique index post_media_post_sequence_key on public.post_media (post_id, sequence)
  where deleted_at is null and replaces_media_id is null;
create unique index post_media_replaces_key on public.post_media (replaces_media_id)
  where replaces_media_id is not null and deleted_at is null;

create index post_media_purge_idx on public.post_media (deleted_at)
  where deleted_at is not null and purged_at is null;

create table public.post_stats (
  post_id         uuid primary key references public.posts (id),
  like_count      integer not null default 0 check (like_count >= 0),
  comment_count   integer not null default 0 check (comment_count >= 0),
  last_updated_at timestamptz not null default now()
);

-- updated_at only moves when the user edits content.
create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger posts_set_updated_at
  before update of title, content, caption on public.posts
  for each row execute function public.set_updated_at();

-- Daily post limit: 4 posts per user per calendar day in Singapore time (GMT+8), all post types.
-- Deleted posts still count (soft delete keeps the row). Security definer so RLS cannot hide
-- the user's deleted posts from the count. The advisory lock stops two parallel inserts from
-- both slipping under the limit.
create function public.posts_enforce_daily_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_daily_limit constant integer := 4;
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

create trigger posts_enforce_daily_limit
  before insert on public.posts
  for each row execute function public.posts_enforce_daily_limit();

-- Every post gets a stats row.
create function public.posts_create_stats()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.post_stats (post_id) values (new.id);
  return new;
end;
$$;

create trigger posts_create_stats
  after insert on public.posts
  for each row execute function public.posts_create_stats();

-- Soft delete / restore of a post carries over to its media rows.
-- The purge job removes the files from the media bucket later and sets purged_at.
create function public.posts_sync_media_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    update public.post_media
       set deleted_at = new.deleted_at
     where post_id = new.id and deleted_at is null;
  elsif new.deleted_at is null and old.deleted_at is not null then
    update public.post_media
       set deleted_at = null
     where post_id = new.id and deleted_at = old.deleted_at and purged_at is null;
  end if;
  return new;
end;
$$;

create trigger posts_sync_media_deleted
  after update of deleted_at on public.posts
  for each row execute function public.posts_sync_media_deleted();

-- Tags. A post's tags are the ones the author added by hand plus every #word in its title,
-- content or caption. post_tags holds the result and is kept in sync by triggers, so clients
-- never write it. At most 10 per post.
--
-- A tag is 1 to 30 characters of any script (letters, digits, marks, emoji) or _, with no
-- whitespace (any width, including no-break and ideographic spaces), punctuation, the ASCII
-- symbols $ + < = > ^ ` | ~, or invisible characters: zero-width space, word joiner, BOM,
-- soft hyphen, bidi controls, Hangul fillers, braille blank and the like. The zero-width
-- joiner and non-joiner are allowed inside a tag (emoji sequences and Persian or Indic words
-- need them) but not at its start or end, and not twice in a row. Stored in Unicode NFC and
-- lowercase. Matching uses the ICU collation so character classes and lowercasing follow
-- Unicode, not the server locale. The frontend uses the same rule.

-- Clean one tag: trim, drop leading #, NFC, lowercase. Does not validate.
create function public.normalize_tag(p_tag text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(normalize(
           regexp_replace(ltrim(regexp_replace(p_tag collate "und-x-icu", '^[[:space:]]+|[[:space:]]+$', '', 'g'), '#'),
                          '^[[:space:]]+', '', 'g'),
           nfc) collate "und-x-icu");
$$;

create function public.is_valid_tag(p_tag text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_tag collate "und-x-icu" ~ '^(?:_|[^[:space:][:punct:][:cntrl:]$+<=>^`|~­͏؜ᅟᅠ឴឵᠎​‎‏‪-‮⁠-⁤⁦-⁯⠀ㅤ﻿ﾠ￹-￻\U0001BCA0-\U0001BCA3\U000E0000-\U000E007F]){1,30}$'
     and p_tag !~ '^[\u200C\u200D]|[\u200C\u200D]$|[\u200C\u200D]{2}'
     and p_tag = public.normalize_tag(p_tag);
$$;

create table public.post_tags (
  post_id    uuid not null references public.posts (id),
  tag        text not null,
  created_at timestamptz not null default now(),
  primary key (post_id, tag),
  constraint post_tags_format check (public.is_valid_tag(tag))
);
-- "Posts with this tag"
create index post_tags_tag_idx on public.post_tags (tag, post_id);

-- #words in a piece of text, normalised, in order, no repeats. A # inside a word, a URL
-- fragment (/#x) or an HTML entity (&#x) is not a tag, and neither is a run longer than 30.
create function public.extract_hashtags(p_text text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(t.tag order by t.pos) filter (where public.is_valid_tag(t.tag)), '{}')
    from (
      select m[1] as tag, min(n) as pos
        from regexp_matches(
               lower(normalize(coalesce(p_text, ''), nfc) collate "und-x-icu") collate "und-x-icu",
               '(?<!(?:_|[^[:space:][:punct:][:cntrl:]$+<=>^`|~­͏؜ᅟᅠ឴឵᠎​‎‏‪-‮⁠-⁤⁦-⁯⠀ㅤ﻿ﾠ￹-￻\U0001BCA0-\U0001BCA3\U000E0000-\U000E007F])|[&/#])#((?:_|[^[:space:][:punct:][:cntrl:]$+<=>^`|~­͏؜ᅟᅠ឴឵᠎​‎‏‪-‮⁠-⁤⁦-⁯⠀ㅤ﻿ﾠ￹-￻\U0001BCA0-\U0001BCA3\U000E0000-\U000E007F]){1,30})(?!(?:_|[^[:space:][:punct:][:cntrl:]$+<=>^`|~­͏؜ᅟᅠ឴឵᠎​‎‏‪-‮⁠-⁤⁦-⁯⠀ㅤ﻿ﾠ￹-￻\U0001BCA0-\U0001BCA3\U000E0000-\U000E007F]))', 'g')
             with ordinality as r(m, n)
       group by m[1]
    ) t;
$$;

-- Clean the hand-added tags: trim, drop a leading #, lowercase, no repeats. Reject bad ones.
create function public.posts_normalize_tags()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_tag  text;
  v_out  text[] := '{}';
begin
  foreach v_tag in array coalesce(new.tags, '{}') loop
    v_tag := public.normalize_tag(v_tag);
    if not public.is_valid_tag(v_tag) then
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

create trigger posts_normalize_tags
  before insert or update of tags on public.posts
  for each row execute function public.posts_normalize_tags();

-- Rebuild post_tags: hand-added tags first, then #words, capped at 10.
create function public.posts_sync_tags()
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
        from unnest(new.tags || public.extract_hashtags(new.title)
                    || public.extract_hashtags(new.content) || public.extract_hashtags(new.caption))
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

create trigger posts_sync_tags
  after insert or update of tags, title, content, caption on public.posts
  for each row execute function public.posts_sync_tags();

-- Daily upload limit: 40 media files per user per calendar day in Singapore time (GMT+8).
-- Every row counts: carousel items, retries that create new rows, replacements, deleted files.
create function public.post_media_enforce_daily_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_daily_limit constant integer := 40;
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

create trigger post_media_enforce_daily_limit
  before insert on public.post_media
  for each row execute function public.post_media_enforce_daily_limit();
