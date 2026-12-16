-- Users can change their username, at most once every 14 days (database setting
-- weblog.username_change_days). Every other table references user_profiles.id, never the
-- username, so posts, comments, likes, settings and post links (/u/<handle>/<id> resolves by
-- id) all follow the new name. Links to the old blog page (/u/<old>) and old @old mentions stop
-- resolving, and the old name is free for anyone to take.

alter table public.user_profiles add column username_changed_at timestamptz;

comment on table public.user_profiles is
  'Created at the end of onboarding. username can change, once per weblog.username_change_days.';
comment on column public.user_profiles.username_changed_at is
  'Last username change; null if never changed. Set by the trigger, not by clients.';

drop trigger user_profiles_lock_username on public.user_profiles;
drop function weblog.user_profiles_lock_username();

-- security definer: weblog.app_setting_int is not executable by clients.
create function weblog.user_profiles_username_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_days constant integer := weblog.app_setting_int('username_change_days', 14);
begin
  -- Clients can only update username (column grant), so a row with the same name is a
  -- service or admin edit, left alone.
  if new.username is not distinct from old.username then
    return new;
  end if;
  if old.username_changed_at > now() - make_interval(days => c_days) then
    raise exception 'username changed too recently'
      using errcode = 'PT429',
            detail = 'next change allowed at ' || (old.username_changed_at + make_interval(days => c_days))::text;
  end if;
  new.username_changed_at := now();
  return new;
end;
$$;

create trigger user_profiles_username_change
  before update on public.user_profiles
  for each row execute function weblog.user_profiles_username_change();

-- Owners may update their own username, and nothing else. Format, reserved names and
-- uniqueness are the existing check and unique constraints.
grant update (username) on public.user_profiles to authenticated;

create policy user_profiles_update on public.user_profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));
