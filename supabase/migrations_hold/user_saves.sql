-- user_saves: private bookmarks. No id, the row is the relationship.
-- A post is saved once per user.
-- Held: needs posts first. Give it a new timestamp when deploying.

create table public.user_saves (
  user_id    uuid not null references public.user_profiles (id),
  post_id    uuid not null references public.posts (id),
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
-- "Everything I saved, newest first".
create index user_saves_user_idx on public.user_saves (user_id, created_at desc);

alter table public.user_saves enable row level security;
revoke all on public.user_saves from anon, authenticated;

grant select, delete on public.user_saves to authenticated;
grant insert (user_id, post_id) on public.user_saves to authenticated;

create policy user_saves_select on public.user_saves
  for select to authenticated using (user_id = (select auth.uid()));
create policy user_saves_insert on public.user_saves
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.posts p where p.id = user_saves.post_id and p.status = 'posted' and p.deleted_at is null)
  );
create policy user_saves_delete on public.user_saves
  for delete to authenticated using (user_id = (select auth.uid()));
