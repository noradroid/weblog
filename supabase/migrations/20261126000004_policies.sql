-- Grants and row level security.
-- Supabase grants ALL on new public tables to anon/authenticated by default.
-- Revoke everything first, then grant only what the browser needs.
-- service_role (used by the Vercel functions) bypasses RLS.

alter table public.user_profiles       enable row level security;
alter table public.posts               enable row level security;
alter table public.post_media          enable row level security;
alter table public.post_stats          enable row level security;
alter table public.comments            enable row level security;
alter table public.post_user_likes     enable row level security;
alter table public.comment_user_likes  enable row level security;
alter table public.user_connections    enable row level security;

revoke all on public.user_profiles, public.posts, public.post_media, public.post_stats,
              public.comments, public.post_user_likes, public.comment_user_likes,
              public.user_connections
  from anon, authenticated;

-- user_profiles: public read, create your own row once. No update, no delete.
grant select on public.user_profiles to anon, authenticated;
grant insert (id, username) on public.user_profiles to authenticated;

create policy user_profiles_select on public.user_profiles
  for select to anon, authenticated using (true);
create policy user_profiles_insert on public.user_profiles
  for insert to authenticated with check (id = (select auth.uid()));

-- posts: posted posts are public, pending ones only to the author.
-- Clients may insert plain text posts directly. Media posts go through prepare_post().
-- Clients may edit title/content/caption. Deleting goes through delete_post().
grant select on public.posts to anon, authenticated;
grant insert (user_id, type, status, title, content, tags) on public.posts to authenticated;
grant update (title, content, caption, tags) on public.posts to authenticated;

create policy posts_select on public.posts
  for select to anon, authenticated
  using (deleted_at is null and (status = 'posted' or user_id = (select auth.uid())));

create policy posts_insert_text on public.posts
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and type = 'text'
    and status = 'posted'
    and content is not null
  );

create policy posts_update_own on public.posts
  for update to authenticated
  using (user_id = (select auth.uid()) and deleted_at is null and status = 'posted')
  with check (user_id = (select auth.uid()));

-- post_media / post_stats / post_tags: read only, and only for posts the caller can see.
grant select on public.post_media, public.post_stats to anon, authenticated;

alter table public.post_tags enable row level security;
revoke all on public.post_tags from anon, authenticated;
grant select on public.post_tags to anon, authenticated;
create policy post_tags_select on public.post_tags
  for select to anon, authenticated
  using (exists (select 1 from public.posts p where p.id = post_tags.post_id));

-- user_friends is a security_invoker view over user_connections, so the follow policies apply.
grant select on public.user_friends to anon, authenticated;

-- user_tag_subscriptions: private to the user.
alter table public.user_tag_subscriptions enable row level security;
revoke all on public.user_tag_subscriptions from anon, authenticated;
grant select, delete on public.user_tag_subscriptions to authenticated;
grant insert (user_id, tag) on public.user_tag_subscriptions to authenticated;
create policy user_tag_subscriptions_select on public.user_tag_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
create policy user_tag_subscriptions_insert on public.user_tag_subscriptions
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy user_tag_subscriptions_delete on public.user_tag_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

create policy post_media_select on public.post_media
  for select to anon, authenticated
  using (
    deleted_at is null
    and replaces_media_id is null   -- a swapped-in file stays hidden until the post edit is committed
    and exists (select 1 from public.posts p where p.id = post_media.post_id)
  );

create policy post_stats_select on public.post_stats
  for select to anon, authenticated
  using (exists (select 1 from public.posts p where p.id = post_stats.post_id));

-- A policy on comments cannot query comments directly (Postgres reports infinite recursion),
-- so the "parent is a live comment on the same post" check lives in a security definer helper.
create function public.is_live_comment_on_post(p_comment_id uuid, p_post_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.comments
     where id = p_comment_id and post_id = p_post_id and deleted_at is null
  );
$$;

-- comments: readable on visible posts, writable on posted ones.
grant select on public.comments to anon, authenticated;
grant insert (post_id, parent_comment_id, user_id, comment) on public.comments to authenticated;
grant update (comment) on public.comments to authenticated;

create policy comments_select on public.comments
  for select to anon, authenticated
  using (
    deleted_at is null
    and exists (select 1 from public.posts p where p.id = comments.post_id)
  );

create policy comments_insert on public.comments
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.posts p where p.id = comments.post_id and p.status = 'posted' and p.deleted_at is null)
    and (
      parent_comment_id is null
      or public.is_live_comment_on_post(parent_comment_id, post_id)
    )
  );

create policy comments_update_own on public.comments
  for update to authenticated
  using (user_id = (select auth.uid()) and deleted_at is null)
  with check (user_id = (select auth.uid()));

-- likes: you can only see and change your own. Totals come from post_stats / comments.like_count.
grant select, delete on public.post_user_likes, public.comment_user_likes to authenticated;
-- created_at is set by the database, never by the client.
grant insert (post_id, user_id) on public.post_user_likes to authenticated;
grant insert (comment_id, user_id) on public.comment_user_likes to authenticated;

create policy post_user_likes_select on public.post_user_likes
  for select to authenticated using (user_id = (select auth.uid()));
create policy post_user_likes_insert on public.post_user_likes
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.posts p where p.id = post_user_likes.post_id and p.status = 'posted' and p.deleted_at is null)
  );
create policy post_user_likes_delete on public.post_user_likes
  for delete to authenticated using (user_id = (select auth.uid()));

create policy comment_user_likes_select on public.comment_user_likes
  for select to authenticated using (user_id = (select auth.uid()));
create policy comment_user_likes_insert on public.comment_user_likes
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.comments c where c.id = comment_user_likes.comment_id and c.deleted_at is null)
  );
create policy comment_user_likes_delete on public.comment_user_likes
  for delete to authenticated using (user_id = (select auth.uid()));

-- user_connections: follows are public, other relationships only visible to user A.
grant select on public.user_connections to anon, authenticated;
grant delete on public.user_connections to authenticated;
grant insert (user_a_id, user_b_id, relationship) on public.user_connections to authenticated;

create policy user_connections_select on public.user_connections
  for select to anon, authenticated
  using (relationship = 'follows' or user_a_id = (select auth.uid()));
create policy user_connections_insert on public.user_connections
  for insert to authenticated with check (user_a_id = (select auth.uid()));
create policy user_connections_delete on public.user_connections
  for delete to authenticated using (user_a_id = (select auth.uid()));
