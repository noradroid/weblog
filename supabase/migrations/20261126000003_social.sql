-- comments, likes, connections, and the counters kept by triggers.

create table public.comments (
  id                uuid primary key default gen_random_uuid(),
  post_id           uuid not null references public.posts (id),
  parent_comment_id uuid,
  user_id           uuid not null references public.user_profiles (id),
  comment           text not null,
  like_count        integer not null default 0 check (like_count >= 0),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,

  constraint comments_comment_len check (char_length(comment) between 1 and 2000),
  constraint comments_id_post_key unique (id, post_id),
  -- A reply must belong to the same post as its parent.
  constraint comments_parent_fk foreign key (parent_comment_id, post_id)
    references public.comments (id, post_id)
);

create index comments_post_idx   on public.comments (post_id, created_at) where deleted_at is null;
create index comments_parent_idx on public.comments (parent_comment_id)   where parent_comment_id is not null;
create index comments_user_idx   on public.comments (user_id, created_at desc);

create trigger comments_set_updated_at
  before update of comment on public.comments
  for each row execute function public.set_updated_at();

create table public.post_user_likes (
  post_id    uuid not null references public.posts (id),
  user_id    uuid not null references public.user_profiles (id),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index post_user_likes_user_idx on public.post_user_likes (user_id, created_at desc);

create table public.comment_user_likes (
  comment_id uuid not null references public.comments (id),
  user_id    uuid not null references public.user_profiles (id),
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id)
);
create index comment_user_likes_user_idx on public.comment_user_likes (user_id, created_at desc);

-- "A <relationship> B", e.g. A follows B. Unfollow = delete the row.
create table public.user_connections (
  user_a_id    uuid not null references public.user_profiles (id),
  user_b_id    uuid not null references public.user_profiles (id),
  relationship text not null,
  created_at   timestamptz not null default now(),
  primary key (user_a_id, user_b_id, relationship),
  constraint user_connections_not_self check (user_a_id <> user_b_id),
  constraint user_connections_relationship_len check (char_length(relationship) between 1 and 32)
);
-- "Who follows B?"
create index user_connections_b_idx on public.user_connections (user_b_id, relationship, created_at desc);

-- Friends: two users who follow each other. Derived from the follow rows, so there is
-- nothing to keep in sync. friends_since is when the second follow happened.
create view public.user_friends
with (security_invoker = true)
as
select a.user_a_id as user_id,
       a.user_b_id as friend_id,
       greatest(a.created_at, b.created_at) as friends_since
  from public.user_connections a
  join public.user_connections b
    on b.user_a_id = a.user_b_id and b.user_b_id = a.user_a_id and b.relationship = 'follows'
 where a.relationship = 'follows';

-- Tags a user subscribes to. Private to the user.
create table public.user_tag_subscriptions (
  user_id    uuid not null references public.user_profiles (id),
  tag        text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, tag),
  constraint user_tag_subscriptions_format check (public.is_valid_tag(tag))
);

-- Counters. Security definer because clients have no write access to the counter columns.

create function public.post_likes_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.post_stats
       set like_count = like_count + 1, last_updated_at = now()
     where post_id = new.post_id;
  else
    update public.post_stats
       set like_count = greatest(like_count - 1, 0), last_updated_at = now()
     where post_id = old.post_id;
  end if;
  return null;
end;
$$;

create trigger post_user_likes_count
  after insert or delete on public.post_user_likes
  for each row execute function public.post_likes_count();

create function public.comment_likes_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.comments set like_count = like_count + 1 where id = new.comment_id;
  else
    update public.comments set like_count = greatest(like_count - 1, 0) where id = old.comment_id;
  end if;
  return null;
end;
$$;

create trigger comment_user_likes_count
  after insert or delete on public.comment_user_likes
  for each row execute function public.comment_likes_count();

-- comment_count counts comments that are not deleted.
create function public.comments_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.deleted_at is null then
      update public.post_stats
         set comment_count = comment_count + 1, last_updated_at = now()
       where post_id = new.post_id;
    end if;
  elsif old.deleted_at is null and new.deleted_at is not null then
    update public.post_stats
       set comment_count = greatest(comment_count - 1, 0), last_updated_at = now()
     where post_id = new.post_id;
  elsif old.deleted_at is not null and new.deleted_at is null then
    update public.post_stats
       set comment_count = comment_count + 1, last_updated_at = now()
     where post_id = new.post_id;
  end if;
  return null;
end;
$$;

create trigger comments_count_ins
  after insert on public.comments
  for each row execute function public.comments_count();

create trigger comments_count_upd
  after update of deleted_at on public.comments
  for each row execute function public.comments_count();
