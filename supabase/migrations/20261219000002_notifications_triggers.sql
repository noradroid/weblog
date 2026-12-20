-- Notification triggers, phase 1: comment, reply, mention.
--   comment  a top-level comment on your post           (post author)
--   reply    a reply to your comment                    (parent comment's author)
--   mention  @you in a posted post or in a comment      (each mentioned user, at most 10 per text)
-- One comment notifies each person once, with the most specific type: reply > comment > mention.
-- Nobody is notified about their own action, or about a post they can't read (a friends post when
-- they aren't a friend, a private one). Deleting a comment or post removes its notifications; an
-- edit adds mentions for new handles and removes them for handles taken out. Changing a post's
-- visibility removes the notifications of people who can no longer read it.

-- @handles in a text, lowercased, in order, no repeats. Same rule as MENTION_RE in App.jsx: an @ not
-- after a letter, digit, _, ., @ or /, then 3 to 30 of a-z 0-9 . _, not followed by a-z 0-9 _.
-- A trailing dot ends the sentence, not the handle. Web addresses are skipped.
create function weblog.extract_mentions(p_text text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(t.h order by t.pos), '{}')
    from (
      select x.h, min(x.n) as pos
        from (
          select lower(rtrim(m[1], '.')) as h, n
            from regexp_matches(
                   regexp_replace(coalesce(p_text, ''), '(https?://|www\.)[^[:space:]<>"]+', ' ', 'gi') collate "und-x-icu",
                   '(?<![[:alnum:]_.@/])@([a-z0-9._]{3,30})(?![a-z0-9_])', 'gi')
                 with ordinality as r(m, n)
        ) x
       where char_length(x.h) >= 3
       group by x.h
    ) t;
$$;

-- Users a text mentions: the first 10 handles that belong to someone.
create function weblog.mention_targets(p_text text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id
    from unnest(weblog.extract_mentions(p_text)) with ordinality as m(h, n)
    join public.user_profiles u on u.username = m.h
   order by m.n
   limit 10;
$$;

-- Can this user read this post? The same rule as the posts_select policy, for any user. An unlisted
-- post counts as readable: being sent its link is what a notification does.
create function weblog.can_see_post(p_post_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.posts p
     where p.id = p_post_id and p.deleted_at is null and p.status = 'posted'
       and (p.user_id = p_user_id
            or p.visibility in ('public', 'profile', 'unlisted')
            or (p.visibility = 'friends' and exists (
                  select 1 from public.user_connections a
                    join public.user_connections b
                      on b.user_a_id = a.user_b_id and b.user_b_id = a.user_a_id and b.relationship = 'follows'
                   where a.relationship = 'follows' and a.user_a_id = p_user_id and a.user_b_id = p.user_id)))
  );
$$;

-- Make a text's mention notifications match the text: add the new ones, remove the ones no longer
-- named. p_comment_id is null for a mention in the post itself. Someone who already has a comment
-- or reply notification for this comment gets no mention as well.
create function weblog.sync_mentions(p_post_id uuid, p_comment_id uuid, p_actor_id uuid, p_text text)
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
   where not exists (select 1 from public.notifications n
                      where n.recipient_id = t and n.comment_id = p_comment_id and n.type in ('comment', 'reply'))
  on conflict do nothing;
end;
$$;

create function weblog.notify_comment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_to   uuid;
  v_type text;
begin
  if new.deleted_at is not null then
    return null;
  end if;

  -- A reply notifies the parent's author only; a top-level comment, the post's author.
  if new.parent_comment_id is not null then
    select user_id, 'reply' into v_to, v_type from public.comments where id = new.parent_comment_id;
  else
    select user_id, 'comment' into v_to, v_type from public.posts where id = new.post_id;
  end if;

  if v_to is not null and v_to <> new.user_id and weblog.can_see_post(new.post_id, v_to) then
    insert into public.notifications (recipient_id, actor_id, type, post_id, comment_id)
    values (v_to, new.user_id, v_type, new.post_id, new.id)
    on conflict do nothing;
  end if;

  perform weblog.sync_mentions(new.post_id, new.id, new.user_id, new.comment);
  return null;
end;
$$;

create trigger comments_notify
  after insert on public.comments
  for each row execute function weblog.notify_comment();

create function weblog.notify_comment_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deleted_at is not null then
    if old.deleted_at is null then
      delete from public.notifications where comment_id = new.id;
    end if;
  elsif new.comment is distinct from old.comment then
    perform weblog.sync_mentions(new.post_id, new.id, new.user_id, new.comment);
  end if;
  return null;
end;
$$;

create trigger comments_notify_change
  after update of comment, deleted_at on public.comments
  for each row execute function weblog.notify_comment_change();

create function weblog.notify_post()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Deleted: its notifications go, the ones about its comments too.
  if new.deleted_at is not null then
    if tg_op = 'UPDATE' and old.deleted_at is null then
      delete from public.notifications where post_id = new.id;
    end if;
    return null;
  end if;

  -- A media post notifies when finalize_post flips it to posted, not while it uploads.
  if new.status <> 'posted' then
    return null;
  end if;

  if tg_op = 'UPDATE' and old.visibility is distinct from new.visibility then
    delete from public.notifications n
     where n.post_id = new.id and not weblog.can_see_post(new.id, n.recipient_id);
  end if;

  if tg_op = 'INSERT' or old.status <> 'posted'
     or old.title is distinct from new.title
     or old.content is distinct from new.content
     or old.caption is distinct from new.caption
     or old.visibility is distinct from new.visibility then
    perform weblog.sync_mentions(new.id, null, new.user_id, concat_ws(E'\n', new.title, new.content, new.caption));
  end if;
  return null;
end;
$$;

create trigger posts_notify
  after insert or update of status, title, content, caption, visibility, deleted_at on public.posts
  for each row execute function weblog.notify_post();

revoke execute on function
  weblog.extract_mentions(text),
  weblog.mention_targets(text),
  weblog.can_see_post(uuid, uuid),
  weblog.sync_mentions(uuid, uuid, uuid, text),
  weblog.notify_comment(),
  weblog.notify_comment_change(),
  weblog.notify_post()
from public, anon, authenticated;
