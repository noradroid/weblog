-- Edits re-notify nobody: a mention removed by an edit is hidden, not deleted, so putting the
-- handle back brings the same row back (its time and read state unchanged) instead of a new ping.
-- Hidden rows are invisible to the client; retention, post deletes and comment deletes still
-- delete them. Also: notification_feed sends at most 300 characters of a post's text and caption.

alter table public.notifications add column removed_at timestamptz;

comment on column public.notifications.removed_at is
  'Set when an edit takes the mention out; cleared if it is put back. Hidden from the recipient while set.';

drop policy notifications_select_own on public.notifications;
create policy notifications_select_own on public.notifications
  for select to authenticated
  using (recipient_id = (select auth.uid()) and removed_at is null);

drop policy notifications_update_own on public.notifications;
create policy notifications_update_own on public.notifications
  for update to authenticated
  using (recipient_id = (select auth.uid()) and removed_at is null)
  with check (recipient_id = (select auth.uid()));

drop index public.notifications_unread_idx;
create index notifications_unread_idx on public.notifications (recipient_id) where read_at is null and removed_at is null;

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

  -- No longer named: hide it.
  update public.notifications n set removed_at = now()
   where n.type = 'mention' and n.post_id = p_post_id
     and n.comment_id is not distinct from p_comment_id
     and n.removed_at is null
     and not (n.recipient_id = any (v_to));

  -- Named: a new mention, or the hidden one back as it was.
  insert into public.notifications (recipient_id, actor_id, type, post_id, comment_id)
  select t, p_actor_id, 'mention', p_post_id, p_comment_id
    from unnest(v_to) as t
   where weblog.notify_wants(t, 'mentions')
     and not exists (select 1 from public.notifications n
                      where n.recipient_id = t and n.comment_id = p_comment_id and n.type in ('comment', 'reply'))
  on conflict (recipient_id, type, post_id, comment_id, actor_id)
  do update set removed_at = null
   where public.notifications.removed_at is not null;
end;
$$;

revoke execute on function weblog.sync_mentions(uuid, uuid, uuid, text) from public, anon, authenticated;

create or replace view public.notification_feed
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
       left(p.content, 300)                          as post_content,
       left(p.caption, 300)                          as post_caption,
       case when c.deleted_at is null then c.comment end as comment_text
  from lines l
  left join public.user_profiles a on a.id = l.actor_id
  left join public.posts p on p.id = l.post_id
  left join public.comments c on c.id = l.comment_id;
