-- Held: needs the posts migrations (is_valid_tag) first.

-- Tags a user subscribes to. Private to the user.
create table public.user_tag_subscriptions (
  user_id    uuid not null references public.user_profiles (id),
  tag        text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, tag),
  constraint user_tag_subscriptions_format check (public.is_valid_tag(tag))
);

-- user_tag_subscriptions: private to the user.
alter table public.user_tag_subscriptions enable row level security;
revoke all on public.user_tag_subscriptions from anon, authenticated;
grant select, delete on public.user_tag_subscriptions to authenticated;
grant insert (user_id, tag) on public.user_tag_subscriptions to authenticated;
create policy user_tag_subscriptions_select on public.user_tag_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
create policy user_tag_subscriptions_insert on public.user_tag_subscriptions
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy user_tag_subscriptions_delete on public.user_tag_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));
