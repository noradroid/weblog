-- The animation that plays behind a blog's posts. Same ids as EFFECTS in the frontend.
alter table public.user_blog_settings
  add column effect text not null default 'none',
  add constraint user_blog_settings_effect_allowed check (
    effect in ('none', 'snow', 'rain', 'fire', 'sunny', 'leaves', 'food', 'cakes')
  );

grant insert (effect), update (effect) on public.user_blog_settings to authenticated;
