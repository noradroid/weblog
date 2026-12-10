-- Grants and row level security.
-- Supabase grants ALL on new public tables to anon/authenticated by default.
-- Revoke everything first, then grant only what the browser needs.
-- service_role (used by the Vercel functions) bypasses RLS.

alter table public.posts      enable row level security;
alter table public.post_media enable row level security;
alter table public.post_stats enable row level security;

revoke all on public.posts, public.post_media, public.post_stats from anon, authenticated;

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
