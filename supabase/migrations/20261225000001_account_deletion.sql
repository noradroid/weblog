-- Account deletion with a grace period.
--   request_account_deletion()   the user deletes their account: deletion_requested_at is set
--   restore_account()            they sign in again in time: it goes back to null
--   list_accounts_to_delete()    the daily cron asks whose time is up (30 days, database setting
--   delete_account(user)         weblog.account_deletion_days), then removes each one for good
--
-- deletion_requested_at is both the "pending" flag and the queue. Nothing else about the content
-- changes (deleted_at is not used), so restoring brings everything back exactly as it was, each
-- post under its own visibility.
--
-- While it is set, everyone else sees the account as if it didn't exist: RLS hides the profile,
-- blog settings, posts (and through them media, stats, tags and comments), their comments on other
-- people's posts, and the notifications they caused. Their handle stays reserved. Their files move
-- from the public media bucket to the private media_hidden one, so direct links stop working too.

alter table public.user_profiles add column deletion_requested_at timestamptz;

comment on column public.user_profiles.deletion_requested_at is
  'When the user deleted their account; null = active. Set and cleared by functions only. The cleanup cron deletes the account for good weblog.account_deletion_days (30) later.';

create index user_profiles_deletion_idx on public.user_profiles (deletion_requested_at)
  where deletion_requested_at is not null;

-- ------------------------------------------------------------- hiding ----

-- Every policy below that looks up another user's profile relies on this one too.
drop policy user_profiles_select on public.user_profiles;
create policy user_profiles_select on public.user_profiles
  for select to anon, authenticated
  using (deletion_requested_at is null or id = (select auth.uid()));

drop policy user_blog_settings_select on public.user_blog_settings;
create policy user_blog_settings_select on public.user_blog_settings
  for select to anon, authenticated
  using (user_id = (select auth.uid())
         or exists (select 1 from public.user_profiles u
                     where u.id = user_blog_settings.user_id and u.deletion_requested_at is null));

-- As in 20261218000002_post_visibility.sql, plus: the author isn't being deleted.
drop policy posts_select on public.posts;
create policy posts_select on public.posts
  for select to anon, authenticated
  using (
    deleted_at is null
    and (
      user_id = (select auth.uid())
      or (status = 'posted'
        and (
          visibility in ('public', 'profile')
          or (visibility = 'unlisted'
              and id::text = (select nullif(current_setting('request.headers', true), '')::json ->> 'x-post-id'))
          or (visibility = 'friends'
              and exists (select 1 from public.user_friends f
                           where f.user_id = (select auth.uid()) and f.friend_id = posts.user_id))
        )
        and exists (select 1 from public.user_profiles u
                     where u.id = posts.user_id and u.deletion_requested_at is null))
    )
  );

-- A comment with no author is what is left of a deleted account's comment that others replied to.
alter table public.comments alter column user_id drop not null;
alter table public.comments add constraint comments_user_or_deleted
  check (user_id is not null or deleted_at is not null);

drop policy comments_select on public.comments;
create policy comments_select on public.comments
  for select to anon, authenticated
  using (
    exists (select 1 from public.posts p where p.id = comments.post_id)
    and (user_id is null
         or user_id = (select auth.uid())
         or exists (select 1 from public.user_profiles u
                     where u.id = comments.user_id and u.deletion_requested_at is null))
  );

drop policy notifications_select_own on public.notifications;
create policy notifications_select_own on public.notifications
  for select to authenticated
  using (recipient_id = (select auth.uid()) and removed_at is null
         and exists (select 1 from public.user_profiles u
                      where u.id = notifications.actor_id and u.deletion_requested_at is null));

-- Is this handle in use? Counts accounts waiting to be deleted, which a select can't see.
create function public.username_taken(p_username text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.user_profiles where username = p_username);
$$;
revoke execute on function public.username_taken(text) from public, anon, authenticated;
grant execute on function public.username_taken(text) to anon, authenticated;

-- A session on another device can outlive the request by up to an hour (its access token). It can't
-- add anything in that time.
create function weblog.account_active()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from public.user_profiles
                      where id = (select auth.uid()) and deletion_requested_at is not null);
$$;
revoke execute on function weblog.account_active() from public, anon, authenticated;
grant execute on function weblog.account_active() to authenticated;  -- used by the policies below

create policy posts_insert_active on public.posts
  as restrictive for insert to authenticated with check ((select weblog.account_active()));
create policy comments_insert_active on public.comments
  as restrictive for insert to authenticated with check ((select weblog.account_active()));
create policy post_user_likes_insert_active on public.post_user_likes
  as restrictive for insert to authenticated with check ((select weblog.account_active()));
create policy comment_user_likes_insert_active on public.comment_user_likes
  as restrictive for insert to authenticated with check ((select weblog.account_active()));
create policy user_connections_insert_active on public.user_connections
  as restrictive for insert to authenticated with check ((select weblog.account_active()));

-- comment_count leaves out hidden comments. Recounted, not adjusted, so it can't drift.
create function weblog.recount_comments(p_post_ids uuid[])
returns void
language sql
security definer
set search_path = ''
as $$
  update public.post_stats s
     set comment_count = (select count(*) from public.comments c
                            join public.user_profiles u on u.id = c.user_id and u.deletion_requested_at is null
                           where c.post_id = s.post_id and c.deleted_at is null),
         last_updated_at = now()
   where s.post_id = any (p_post_ids);
$$;

create function weblog.user_profiles_deletion_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform weblog.recount_comments(array(select distinct post_id from public.comments where user_id = new.id));
  return null;
end;
$$;

create trigger user_profiles_deletion_change
  after update of deletion_requested_at on public.user_profiles
  for each row
  when ((old.deletion_requested_at is null) <> (new.deletion_requested_at is null))
  execute function weblog.user_profiles_deletion_change();

revoke execute on function
  weblog.recount_comments(uuid[]), weblog.user_profiles_deletion_change()
from public, anon, authenticated;

-- ------------------------------------------------- request and restore ----

-- Asking twice keeps the first date. Returns when the account will be deleted for good.
create function public.request_account_deletion()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_at timestamptz;
begin
  update public.user_profiles
     set deletion_requested_at = coalesce(deletion_requested_at, now())
   where id = (select auth.uid())
  returning deletion_requested_at into v_at;
  if not found then
    raise exception 'account not found' using errcode = 'PT404';
  end if;
  return v_at + make_interval(days => weblog.app_setting_int('account_deletion_days', 30)::integer);
end;
$$;

-- True when there was a pending deletion to cancel.
create function public.restore_account()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.user_profiles
     set deletion_requested_at = null
   where id = (select auth.uid()) and deletion_requested_at is not null;
  return found;
end;
$$;

revoke execute on function public.request_account_deletion(), public.restore_account() from public, anon, authenticated;
grant execute on function public.request_account_deletion(), public.restore_account() to authenticated;

-- -------------------------------------------------------------- files ----

-- Holds the files of accounts waiting to be deleted, under the same keys as in media. Private, and
-- with no policies on storage.objects, so only the service role reads or writes it.
insert into storage.buckets (id, name, public) values ('media_hidden', 'media_hidden', false)
on conflict (id) do update set public = excluded.public;

-- Files in the wrong bucket for their owner's state, worked out from the state itself, so a run that
-- stops halfway is finished by the next one (api/account/media, or the cleanup cron).
--   hide    in media, the owner is being deleted             -> media_hidden
--   show    in media_hidden, the owner is active again       -> media
--   remove  in media_hidden, the owner is gone               -> delete
create function public.list_misplaced_media(p_user_id uuid default null, p_limit integer default 200)
returns table (name text, action text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name,
         case when o.bucket_id = 'media' then 'hide' when u.id is null then 'remove' else 'show' end
    from storage.objects o
    left join public.user_profiles u on u.id::text = split_part(o.name, '/', 2)
   where (p_user_id is null or o.name like 'u/' || p_user_id || '/%')
     and ((o.bucket_id = 'media' and u.deletion_requested_at is not null)
       or (o.bucket_id = 'media_hidden' and u.deletion_requested_at is null))
   order by o.created_at
   limit p_limit;
$$;

revoke execute on function public.list_misplaced_media(uuid, integer) from public, anon, authenticated;
grant execute on function public.list_misplaced_media(uuid, integer) to service_role;

-- ------------------------------------------------------ the queued job ----

create function public.list_accounts_to_delete(p_limit integer default 50)
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.user_profiles
   where deletion_requested_at <= now() - make_interval(days => weblog.app_setting_int('account_deletion_days', 30)::integer)
   order by deletion_requested_at
   limit p_limit;
$$;

-- Deletes the account, its sign-in and everything it made, in one transaction. Returns the media
-- files not yet removed, for the caller to remove from both buckets; any it misses have no row left,
-- so list_misplaced_media and list_orphan_media_objects find them on the next run. Returns null, and changes nothing, when the
-- account isn't due: the row lock means someone signing in at this moment either restores it
-- first or finds it gone.
create function public.delete_account(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_posts     uuid[];
  v_commented uuid[];  -- other people's posts they commented on
  v_files     jsonb;
begin
  perform 1 from public.user_profiles
   where id = p_user_id
     and deletion_requested_at <= now() - make_interval(days => weblog.app_setting_int('account_deletion_days', 30)::integer)
     for update;
  if not found then
    return null;
  end if;

  v_posts := array(select id from public.posts where user_id = p_user_id);
  v_commented := array(select distinct post_id from public.comments
                        where user_id = p_user_id and post_id <> all (v_posts));
  select coalesce(jsonb_agg(jsonb_build_object('object_key', object_key, 'preview_key', preview_key)), '[]'::jsonb)
    into v_files
    from public.post_media where post_id = any (v_posts) and purged_at is null;

  -- Likes: theirs, and everyone's on what is going. The triggers keep like counts right.
  delete from public.comment_user_likes l
   where l.user_id = p_user_id
      or exists (select 1 from public.comments c
                  where c.id = l.comment_id and (c.user_id = p_user_id or c.post_id = any (v_posts)));
  delete from public.post_user_likes where user_id = p_user_id or post_id = any (v_posts);

  delete from public.notifications n
   where n.recipient_id = p_user_id or n.actor_id = p_user_id or n.post_id = any (v_posts)
      or exists (select 1 from public.comments c where c.id = n.comment_id and c.user_id = p_user_id);

  delete from public.comments where post_id = any (v_posts);

  -- Their comments elsewhere go, last replies first. One that somebody else replied to stays as a
  -- blank "deleted" row with no author, so the replies keep their place.
  loop
    delete from public.comments c
     where c.user_id = p_user_id
       and not exists (select 1 from public.comments r where r.parent_comment_id = c.id);
    exit when not found;
  end loop;
  update public.comments
     set comment = '', deleted_at = coalesce(deleted_at, now()), user_id = null
   where user_id = p_user_id;
  perform weblog.recount_comments(v_commented);

  delete from public.post_tags  where post_id = any (v_posts);
  delete from public.post_stats where post_id = any (v_posts);
  delete from public.post_media where post_id = any (v_posts);
  delete from public.posts      where user_id = p_user_id;

  delete from public.user_tag_subscriptions where user_id = p_user_id;
  delete from public.user_connections where user_a_id = p_user_id or user_b_id = p_user_id;

  -- The profile, blog settings and notification settings go with it (on delete cascade).
  delete from auth.users where id = p_user_id;

  return v_files;
end;
$$;

revoke execute on function public.list_accounts_to_delete(integer), public.delete_account(uuid) from public, anon, authenticated;
grant execute on function public.list_accounts_to_delete(integer), public.delete_account(uuid) to service_role;
