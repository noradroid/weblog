-- user_profiles: one row per onboarded user.
-- Signing in with Google only creates auth.users. This row is inserted when the
-- user finishes onboarding (picks a username), so every other table can reference it.

create table public.user_profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  username   text not null,
  created_at timestamptz not null default now(),

  constraint user_profiles_username_key unique (username),
  -- 3 to 30 of a-z 0-9 . _, at least two letters or digits, no leading or trailing dot, no "..".
  constraint user_profiles_username_format check (
    username ~ '^[a-z0-9._]{3,30}$'
    and username ~ '[a-z0-9][^a-z0-9]*[a-z0-9]'
    and username !~ '^\.|\.$|\.\.'
  ),
  constraint user_profiles_username_reserved check (
    username <> all (array[
      'admin', 'administrator', 'root', 'system', 'support', 'help', 'staff', 'moderator', 'mod',
      'strayblog', 'official', 'api', 'www', 'app', 'login', 'logout', 'signin', 'signup',
      'settings', 'about', 'terms', 'privacy', 'null', 'undefined', 'me', 'user', 'users'
    ])
  )
);

comment on table public.user_profiles is
  'Created at the end of onboarding. username is immutable.';

-- Usernames never change (handles are referenced in links and mentions).
create function public.user_profiles_lock_username()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.username is distinct from old.username then
    raise exception 'username cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger user_profiles_lock_username
  before update on public.user_profiles
  for each row execute function public.user_profiles_lock_username();
