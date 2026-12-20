-- Notifications, phase 2: likes, grouped in the inbox, and per-user notification settings.
--   post_like     a like on your post      (post author)
--   comment_like  a like on your comment   (comment author)
-- Rows stay one per like, so an unlike deletes exactly one row. notification_feed groups them into
-- one line per liked post or comment ("@ana and 4 others liked your post") when the inbox is read.
-- user_notification_settings turns off likes, mentions and (phase 3) follows. Comments and replies
-- on your own content can't be turned off. A setting stops future notifications only.

-- One optional row per user; no row means every type is on.
create table public.user_notification_settings (
  user_id    uuid primary key references public.user_profiles (id) on delete cascade,
  likes      boolean not null default true,   -- post_like and comment_like
  mentions   boolean not null default true,
  follows    boolean not null default true,   -- follow and friend
  updated_at timestamptz not null default now()
);

comment on table public.user_notification_settings is
  'Which notifications a user gets. No row means all on. Private to the user.';

create function weblog.user_notification_settings_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger user_notification_settings_set_updated_at
  before update on public.user_notification_settings
  for each row execute function weblog.user_notification_settings_set_updated_at();

alter table public.user_notification_settings enable row level security;
revoke all on public.user_notification_settings from anon, authenticated;

-- Read and write your own row. No delete. user_id is in the update grant because a PostgREST upsert
-- sets every column it was sent; the policy keeps it yours.
grant select on public.user_notification_settings to authenticated;
grant insert (user_id, likes, mentions, follows) on public.user_notification_settings to authenticated;
grant update (user_id, likes, mentions, follows) on public.user_notification_settings to authenticated;

create policy user_notification_settings_select on public.user_notification_settings
  for select to authenticated using (user_id = (select auth.uid()));
create policy user_notification_settings_insert on public.user_notification_settings
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy user_notification_settings_update on public.user_notification_settings
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Does this user want this kind of notification? kind: likes | mentions | follows.
create function weblog.notify_wants(p_user_id uuid, p_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case p_kind when 'likes' then s.likes when 'mentions' then s.mentions when 'follows' then s.follows end
      from public.user_notification_settings s where s.user_id = p_user_id
  ), true);
$$;

-- sync_mentions again, now checking the mentions setting. Removing still uses everyone named who can
-- read the post, so turning mentions off doesn't delete mentions already written.
create or replace function weblog.sync_mentions(p_post_id uuid, p_comment_id uuid, p_actor_id uuid, p_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_to uuid[];
begin
  select coalesce(array_agg(t), '{}') into v_to
    from weblog.mention_targets(p_text) as t
   where t <> p_actor_id and weblog.can_see_post(p_post_id, t);

  delete from public.notifications n
   where n.type = 'mention' and n.post_id = p_post_id
     and n.comment_id is not distinct from p_comment_id
     and not (n.recipient_id = any (v_to));

  insert into public.notifications (recipient_id, actor_id, type, post_id, comment_id)
  select t, p_actor_id, 'mention', p_post_id, p_comment_id
    from unnest(v_to) as t
   where weblog.notify_wants(t, 'mentions')
     and not exists (select 1 from public.notifications n
                      where n.recipient_id = t and n.comment_id = p_comment_id and n.type in ('comment', 'reply'))
  on conflict do nothing;
end;
$$;

-- A like on a post notifies its author; an unlike removes that row, read or not.
create function weblog.notify_post_like()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_to uuid;
begin
  if tg_op = 'DELETE' then
    delete from public.notifications
     where type = 'post_like' and post_id = old.post_id and actor_id = old.user_id and comment_id is null;
    return null;
  end if;

  select user_id into v_to from public.posts where id = new.post_id;
  if v_to is not null and v_to <> new.user_id
     and weblog.can_see_post(new.post_id, v_to) and weblog.notify_wants(v_to, 'likes') then
    insert into public.notifications (recipient_id, actor_id, type, post_id)
    values (v_to, new.user_id, 'post_like', new.post_id)
    on conflict do nothing;
  end if;
  return null;
end;
$$;

create trigger post_user_likes_notify
  after insert or delete on public.post_user_likes
  for each row execute function weblog.notify_post_like();

-- A like on a comment notifies its author, unless the comment is deleted or they can no longer read
-- the post. An unlike removes that row.
create function weblog.notify_comment_like()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_to   uuid;
  v_post uuid;
begin
  if tg_op = 'DELETE' then
    delete from public.notifications
     where type = 'comment_like' and comment_id = old.comment_id and actor_id = old.user_id;
    return null;
  end if;

  select user_id, post_id into v_to, v_post from public.comments where id = new.comment_id and deleted_at is null;
  if v_to is not null and v_to <> new.user_id
     and weblog.can_see_post(v_post, v_to) and weblog.notify_wants(v_to, 'likes') then
    insert into public.notifications (recipient_id, actor_id, type, post_id, comment_id)
    values (v_to, new.user_id, 'comment_like', v_post, new.comment_id)
    on conflict do nothing;
  end if;
  return null;
end;
$$;

create trigger comment_user_likes_notify
  after insert or delete on public.comment_user_likes
  for each row execute function weblog.notify_comment_like();

revoke execute on function
  weblog.user_notification_settings_set_updated_at(),
  weblog.notify_wants(uuid, text),
  weblog.notify_post_like(),
  weblog.notify_comment_like()
from public, anon, authenticated;

-- The inbox, one line per notification, except likes: one line per liked post or comment, with the
-- newest liker, how many liked it, the newest time, and unread if any like in it is. A new like
-- moves the line to the top and makes it unread again. The actor, post and comment are joined here,
-- each through its own RLS, so a post the reader can't see comes back with its columns null.
-- security_invoker: the notifications policy applies, so each user only groups their own rows.
create view public.notification_feed
with (security_invoker = true)
as
with lines as (
  select (array_agg(n.id order by n.created_at desc))[1]       as id,
         n.recipient_id, n.type, n.post_id, n.comment_id,
         (array_agg(n.actor_id order by n.created_at desc))[1] as actor_id,
         count(*)::int                                         as actor_count,
         max(n.created_at)                                     as created_at,
         bool_or(n.read_at is null)                            as unread
    from public.notifications n
   where n.type in ('post_like', 'comment_like')
   group by n.recipient_id, n.type, n.post_id, n.comment_id
  union all
  select n.id, n.recipient_id, n.type, n.post_id, n.comment_id, n.actor_id,
         1, n.created_at, n.read_at is null
    from public.notifications n
   where n.type not in ('post_like', 'comment_like')
)
select l.id, l.recipient_id, l.type, l.post_id, l.comment_id, l.actor_id, l.actor_count, l.created_at, l.unread,
       a.username                                    as actor_username,
       p.title                                       as post_title,
       p.content                                     as post_content,
       p.caption                                     as post_caption,
       case when c.deleted_at is null then c.comment end as comment_text
  from lines l
  left join public.user_profiles a on a.id = l.actor_id
  left join public.posts p on p.id = l.post_id
  left join public.comments c on c.id = l.comment_id;

revoke all on public.notification_feed from anon, authenticated;
grant select on public.notification_feed to authenticated;
