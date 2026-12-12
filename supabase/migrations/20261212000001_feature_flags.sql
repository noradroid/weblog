-- feature_flags: switches read by the browser. Everyone can read them; nobody but the
-- project owner can write them (SQL editor / migrations, which run as postgres).
-- A flag that is disabled or soft-deleted reads as its default_value.

create table public.feature_flags (
  id              bigint generated always as identity primary key,
  feature_flag    text not null,
  value           jsonb not null,
  default_value   jsonb not null,
  possible_values jsonb not null default '[]'::jsonb,
  enabled         boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,

  constraint feature_flags_name_format check (feature_flag ~ '^[a-z][a-z0-9_]{0,62}$'),
  constraint feature_flags_possible_values_array check (jsonb_typeof(possible_values) = 'array'),
  -- An empty possible_values list allows any value.
  constraint feature_flags_value_allowed check (
    possible_values = '[]'::jsonb
    or (possible_values @> jsonb_build_array(value) and possible_values @> jsonb_build_array(default_value))
  )
);

create unique index feature_flags_name_live on public.feature_flags (feature_flag) where deleted_at is null;

comment on table public.feature_flags is
  'Site-wide feature flags. Public read, owner-only write. Disabled or deleted flags read as default_value.';

create function public.feature_flags_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger feature_flags_set_updated_at
  before update on public.feature_flags
  for each row execute function public.feature_flags_set_updated_at();

alter table public.feature_flags enable row level security;

-- No insert/update/delete grants or policies for anon/authenticated: only postgres can write.
-- service_role is revoked too, so the Vercel functions can't change flags either.
revoke all on public.feature_flags from anon, authenticated, service_role;
grant select on public.feature_flags to anon, authenticated, service_role;

create policy feature_flags_select on public.feature_flags
  for select to anon, authenticated
  using (deleted_at is null);

insert into public.feature_flags (feature_flag, value, default_value, possible_values, enabled)
values ('dev_mode', 'true', 'false', '[true, false]', true);
