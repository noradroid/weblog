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
  uploaded_at      timestamptz,     -- null = still uploading
  deleted_at       timestamptz,
  purged_at        timestamptz,     -- R2 objects removed

  constraint post_media_object_key_key  unique (object_key),
  constraint post_media_preview_key_key unique (preview_key),
  constraint post_media_post_sequence_key unique (post_id, sequence),
  constraint post_media_sequence_range check (sequence between 1 and 10),
  constraint post_media_size_positive check (size_bytes > 0)
);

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
-- The purge job removes the R2 objects later and sets purged_at.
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
     where post_id = new.id and deleted_at is not null and purged_at is null;
  end if;
  return new;
end;
$$;

create trigger posts_sync_media_deleted
  after update of deleted_at on public.posts
  for each row execute function public.posts_sync_media_deleted();
