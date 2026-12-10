-- Grants and row level security.
-- Supabase grants ALL on new public tables to anon/authenticated by default.
-- Revoke everything first, then grant only what the browser needs.
-- service_role (used by the Vercel functions) bypasses RLS.

alter table public.comments           enable row level security;
alter table public.post_user_likes    enable row level security;
alter table public.comment_user_likes enable row level security;
alter table public.user_connections   enable row level security;

revoke all on public.comments, public.post_user_likes, public.comment_user_likes, public.user_connections
  from anon, authenticated;

-- user_friends is a security_invoker view over user_connections, so the follow policies apply.
grant select on public.user_friends to anon, authenticated;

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

-- Deleted comments stay readable (text blanked) so replies keep their place.
create policy comments_select on public.comments
  for select to anon, authenticated
  using (exists (select 1 from public.posts p where p.id = comments.post_id));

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

-- delete_comment: owner-only soft delete. The row stays and its text is blanked.
create function public.delete_comment(p_comment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.comments
     set deleted_at = now(), comment = ''
   where id = p_comment_id and user_id = (select auth.uid()) and deleted_at is null;
  if not found then
    raise exception 'comment not found' using errcode = 'PT404';
  end if;
end;
$$;

-- Supabase grants execute on new functions to anon/authenticated by default.
revoke execute on function
  public.post_likes_count(), public.comment_likes_count(), public.comments_count(),
  public.is_live_comment_on_post(uuid, uuid), public.delete_comment(uuid)
from public, anon, authenticated;
grant execute on function
  public.delete_comment(uuid),
  public.is_live_comment_on_post(uuid, uuid)  -- used by the comments insert policy
to authenticated;
