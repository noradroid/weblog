-- notifications: the Activity inbox. One row per event, written only by triggers
-- (20261219000002_notifications_triggers.sql); the browser reads its own rows and marks them read.
--   type: comment | reply | mention (phase 1); post_like | comment_like | follow | friend later.
-- No text is copied in: the inbox joins the comment and the post, so it shows their current text.

create table public.notifications (
  id           uuid primary key default gen_random_uuid(),
  -- Cascade, so notifications never block deleting a user once that is designed.
  recipient_id uuid not null references public.user_profiles (id) on delete cascade,
  actor_id     uuid not null references public.user_profiles (id) on delete cascade,
  type         text not null,
  post_id      uuid references public.posts (id),
  comment_id   uuid references public.comments (id),
  created_at   timestamptz not null default now(),
  read_at      timestamptz,
  constraint notifications_not_self check (recipient_id <> actor_id),
  constraint notifications_type_len check (char_length(type) between 1 and 32)
);

comment on table public.notifications is
  'Activity inbox. Written by triggers only; the recipient reads their rows and sets read_at.';

-- One notification per (who, what, on what, by whom). Re-firing is a no-op.
create unique index notifications_dedupe_key on public.notifications
  (recipient_id, type, post_id, comment_id, actor_id) nulls not distinct;
-- Inbox, newest first.
create index notifications_inbox_idx  on public.notifications (recipient_id, created_at desc);
-- Unread dot.
create index notifications_unread_idx on public.notifications (recipient_id) where read_at is null;
-- Post and comment deletes remove their notifications by these.
create index notifications_post_idx    on public.notifications (post_id)    where post_id is not null;
create index notifications_comment_idx on public.notifications (comment_id) where comment_id is not null;
-- Retention.
create index notifications_created_idx on public.notifications (created_at);

alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;

-- Read your own; mark your own read. The column grant limits what an update can change.
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

create policy notifications_select_own on public.notifications
  for select to authenticated
  using (recipient_id = (select auth.uid()));

create policy notifications_update_own on public.notifications
  for update to authenticated
  using (recipient_id = (select auth.uid()))
  with check (recipient_id = (select auth.uid()));

-- cleanup_notifications: the daily cron's retention step.
create function public.cleanup_notifications(p_older_than interval default interval '90 days')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.notifications where created_at < now() - p_older_than;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.cleanup_notifications(interval) from public, anon, authenticated;
grant execute on function public.cleanup_notifications(interval) to service_role;
