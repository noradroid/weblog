-- user_connections: follows and friends. A connection is visible only to the two users in it.

-- "A <relationship> B", e.g. A follows B. Unfollow = delete the row.
create table public.user_connections (
  user_a_id    uuid not null references public.user_profiles (id),
  user_b_id    uuid not null references public.user_profiles (id),
  relationship text not null,
  created_at   timestamptz not null default now(),
  primary key (user_a_id, user_b_id, relationship),
  constraint user_connections_not_self check (user_a_id <> user_b_id),
  constraint user_connections_relationship_len check (char_length(relationship) between 1 and 32)
);
-- "Who follows B?"
create index user_connections_b_idx on public.user_connections (user_b_id, relationship, created_at desc);

-- Friends: two users who follow each other. Derived from the follow rows, so there is
-- nothing to keep in sync. friends_since is when the second follow happened.
create view public.user_friends
with (security_invoker = true)
as
select a.user_a_id as user_id,
       a.user_b_id as friend_id,
       greatest(a.created_at, b.created_at) as friends_since
  from public.user_connections a
  join public.user_connections b
    on b.user_a_id = a.user_b_id and b.user_b_id = a.user_a_id and b.relationship = 'follows'
 where a.relationship = 'follows';

alter table public.user_connections enable row level security;
revoke all on public.user_connections from anon, authenticated;

-- user_friends is a security_invoker view over user_connections, so the follow policies apply.
grant select on public.user_friends to anon, authenticated;

-- user_connections: you see your own connections and the follows of you; other relationships
-- (blocks, mutes) only to user A. Nobody sees connections between two other users.
grant select on public.user_connections to anon, authenticated;
grant delete on public.user_connections to authenticated;
grant insert (user_a_id, user_b_id, relationship) on public.user_connections to authenticated;

create policy user_connections_select on public.user_connections
  for select to anon, authenticated
  using (user_a_id = (select auth.uid())
         or (relationship = 'follows' and user_b_id = (select auth.uid())));
create policy user_connections_insert on public.user_connections
  for insert to authenticated with check (user_a_id = (select auth.uid()));
create policy user_connections_delete on public.user_connections
  for delete to authenticated using (user_a_id = (select auth.uid()));
