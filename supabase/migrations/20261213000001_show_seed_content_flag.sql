-- show_seed_content: the demo posts, comments and people in the app. Off in production.
insert into public.feature_flags (feature_flag, value, default_value, possible_values, enabled)
values ('show_seed_content', 'false', 'false', '[true, false]', true);
