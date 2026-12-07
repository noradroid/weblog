-- The colour a blog is shown in, for every visitor. Same ids as PALETTES in the frontend.
alter table public.user_blog_settings
  add column palette text not null default 'mist',
  add constraint user_blog_settings_palette_allowed check (palette in ('mist', 'heather', 'news'));

grant insert (palette), update (palette) on public.user_blog_settings to authenticated;
