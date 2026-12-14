-- Local only: `supabase db reset` runs this, `db push` does not.
-- The dev user that pretend sign-in uses with `npm run dev:local` (src/devAuth.jsx). It has no
-- profile, so the first sign-in asks for a handle. Its id must match DEV_USER_ID in devAuth.jsx.
-- Auth needs the token columns to be '' rather than null.
insert into auth.users (
  id, instance_id, aud, role, email, email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token
) values (
  '00000000-0000-4000-8000-00000000de01', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
  'dev@localhost', now(), now(), now(),
  '{"provider": "dev", "providers": ["dev"]}', '{"name": "dev"}',
  '', '', '', '', '', '', '', ''
);
