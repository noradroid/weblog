-- save_folders: a user's own folders for saved posts. save_folder_id null = not in a folder.
-- Held: needs user_saves (migrations_hold/user_saves.sql) first. Give it a new timestamp when deploying.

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
  for each row execute function weblog.set_updated_at();

alter table public.user_saves add column save_folder_id uuid;
-- The folder must belong to the same user. Deleting a folder unfiles its saves.
alter table public.user_saves add constraint user_saves_folder_fk foreign key (save_folder_id, user_id)
  references public.save_folders (id, user_id) on delete set null (save_folder_id);
-- "What is in folder X".
create index user_saves_folder_idx on public.user_saves (user_id, save_folder_id, created_at desc)
  where save_folder_id is not null;

alter table public.save_folders enable row level security;
revoke all on public.save_folders from anon, authenticated;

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

-- Moving a save between folders.
grant insert (save_folder_id) on public.user_saves to authenticated;
grant update (save_folder_id) on public.user_saves to authenticated;
create policy user_saves_update on public.user_saves
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
