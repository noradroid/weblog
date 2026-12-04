-- save_folders: a user's own folders for saved posts.
-- user_saves: private bookmarks. No id, the row is the relationship.
-- A post is saved once per user. save_folder_id null = not in a folder.

create table public.save_folders (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.user_profiles (id),
  name       text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint save_folders_name_len check (char_length(name) between 1 and 50),
  constraint save_folders_user_name_key unique (user_id, name),
  constraint save_folders_id_user_key unique (id, user_id)  -- target of the composite FK below
);

create trigger save_folders_set_updated_at
  before update of name on public.save_folders
  for each row execute function public.set_updated_at();

create table public.user_saves (
  user_id        uuid not null references public.user_profiles (id),
  post_id        uuid not null references public.posts (id),
  save_folder_id uuid,
  created_at     timestamptz not null default now(),
  primary key (user_id, post_id),
  -- The folder must belong to the same user. Deleting a folder unfiles its saves.
  constraint user_saves_folder_fk foreign key (save_folder_id, user_id)
    references public.save_folders (id, user_id) on delete set null (save_folder_id)
);
-- "Everything I saved, newest first" and "what is in folder X".
create index user_saves_user_idx on public.user_saves (user_id, save_folder_id, created_at desc);

alter table public.save_folders enable row level security;
alter table public.user_saves   enable row level security;
revoke all on public.save_folders, public.user_saves from anon, authenticated;

grant select, delete on public.save_folders to authenticated;
grant insert (user_id, name) on public.save_folders to authenticated;
grant update (name) on public.save_folders to authenticated;

create policy save_folders_select on public.save_folders
  for select to authenticated using (user_id = (select auth.uid()));
create policy save_folders_insert on public.save_folders
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy save_folders_update on public.save_folders
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy save_folders_delete on public.save_folders
  for delete to authenticated using (user_id = (select auth.uid()));

grant select, delete on public.user_saves to authenticated;
grant insert (user_id, post_id, save_folder_id) on public.user_saves to authenticated;
grant update (save_folder_id) on public.user_saves to authenticated;

create policy user_saves_select on public.user_saves
  for select to authenticated using (user_id = (select auth.uid()));
create policy user_saves_insert on public.user_saves
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.posts p where p.id = user_saves.post_id and p.status = 'posted' and p.deleted_at is null)
  );
create policy user_saves_update on public.user_saves
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy user_saves_delete on public.user_saves
  for delete to authenticated using (user_id = (select auth.uid()));
