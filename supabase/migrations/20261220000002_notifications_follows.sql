-- Notifications, phase 3: follows and friends.
--   follow  someone follows you                                   (the followed user)
--   friend  a follow that makes two users follow each other       (both users)
-- A follow that makes a friendship notifies the followed user as a friend, not as a follow as well.
-- Unfollowing removes the follow and both friend notifications, read or not. The follows setting in
-- user_notification_settings turns both types off.

create function weblog.notify_follow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a uuid;
  v_b uuid;
begin
  if tg_op = 'DELETE' then
    if old.relationship <> 'follows' then
      return null;
    end if;
    delete from public.notifications
     where post_id is null and comment_id is null
       and ((type = 'follow' and recipient_id = old.user_b_id and actor_id = old.user_a_id)
         or (type = 'friend' and ((recipient_id = old.user_a_id and actor_id = old.user_b_id)
                               or (recipient_id = old.user_b_id and actor_id = old.user_a_id))));
    return null;
  end if;

  if new.relationship <> 'follows' then
    return null;
  end if;
  v_a := new.user_a_id;  -- who followed
  v_b := new.user_b_id;  -- who was followed

  if exists (select 1 from public.user_connections
              where user_a_id = v_b and user_b_id = v_a and relationship = 'follows') then
    insert into public.notifications (recipient_id, actor_id, type)
    select r.recipient, r.actor, 'friend'
      from (values (v_b, v_a), (v_a, v_b)) as r(recipient, actor)
     where weblog.notify_wants(r.recipient, 'follows')
    on conflict do nothing;
  elsif weblog.notify_wants(v_b, 'follows') then
    insert into public.notifications (recipient_id, actor_id, type)
    values (v_b, v_a, 'follow')
    on conflict do nothing;
  end if;
  return null;
end;
$$;

create trigger user_connections_notify
  after insert or delete on public.user_connections
  for each row execute function weblog.notify_follow();

revoke execute on function weblog.notify_follow() from public, anon, authenticated;
