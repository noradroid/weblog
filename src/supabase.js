import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
const googleId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
const ssoOff =
  import.meta.env.DEV && import.meta.env.VITE_SSO_ENABLED !== 'true';

if ((!url || !key || !googleId) && !ssoOff) {
  const missing = [
    !url && 'VITE_SUPABASE_URL',
    !key && 'VITE_SUPABASE_ANON_KEY',
    !googleId && 'VITE_GOOGLE_CLIENT_ID',
  ]
    .filter(Boolean)
    .join(' and ');
  throw new Error(
    `${missing} not set. Set ${missing} in .env, or set VITE_SSO_ENABLED=false.`,
  );
}

export const supabase =
  url && key
    ? createClient(url, key, {
        auth: { detectSessionInUrl: false, persistSession: true },
      })
    : null;
