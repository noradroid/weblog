-- user_blog_settings: how a user's blog (/u/<username>) looks to everyone who visits it.
-- Optional one-to-one with user_profiles: no row means every default. The client upserts
-- the row the first time the user saves. New customisation options become columns here.

create table public.user_blog_settings (
  user_id     uuid primary key references public.user_profiles (id) on delete cascade,
  blog_name   text,
  description text,
  layout      text not null default 'grid',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  -- Unset is null, never blank.
  constraint user_blog_settings_blog_name_format check (
    char_length(blog_name) <= 40 and blog_name ~ '\S' and blog_name !~ '[[:cntrl:]]'
  ),
  constraint user_blog_settings_description_format check (
    char_length(description) <= 300 and description ~ '\S'
  ),
  -- The browser writes this table directly, so the allowed values are checked here.
  constraint user_blog_settings_layout_allowed check (layout in ('grid', 'feed'))
);

comment on table public.user_blog_settings is
  'Public customisation of a user''s blog page. No row means defaults.';

create function public.user_blog_settings_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger user_blog_settings_set_updated_at
  before update on public.user_blog_settings
  for each row execute function public.user_blog_settings_set_updated_at();

alter table public.user_blog_settings enable row level security;

revoke all on public.user_blog_settings from anon, authenticated;

-- Public read, write your own row. No delete.
grant select on public.user_blog_settings to anon, authenticated;
grant insert (user_id, blog_name, description, layout) on public.user_blog_settings to authenticated;
-- user_id is here because a PostgREST upsert sets every column it was sent. The policy keeps it yours.
grant update (user_id, blog_name, description, layout) on public.user_blog_settings to authenticated;

create policy user_blog_settings_select on public.user_blog_settings
  for select to anon, authenticated using (true);
create policy user_blog_settings_insert on public.user_blog_settings
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy user_blog_settings_update on public.user_blog_settings
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
