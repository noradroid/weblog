import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
const ssoOff = import.meta.env.DEV && import.meta.env.VITE_SSO_ENABLED !== 'true';

if ((!url || !key) && !ssoOff) {
  const missing = [!url && 'VITE_SUPABASE_URL', !key && 'VITE_SUPABASE_ANON_KEY'].filter(Boolean).join(' and ');
  throw new Error(`${missing} not set. Set ${missing} in .env, or set VITE_SSO_ENABLED=false.`);
}

export const supabase = url && key
  ? createClient(url, key, {
      auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true },
    })
  : null;
