import React, { useEffect, useState } from "react";
import { supabase } from "./supabase.js";
import { DELETION_DAYS, requestAccountDeletion, restoreAccount, usernameTaken } from "./account.js";

export const SSO_ENABLED = import.meta.env.VITE_SSO_ENABLED === "true";
export const DEV_BYPASS = import.meta.env.DEV && !SSO_ENABLED;

const KEY = "strayblog:dev-auth";

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function save(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage blocked */ }
}

// Against a local Supabase (npm run dev:local), pretend sign-in uses a real session for the seeded
// dev user, so the database accepts its writes. Against anything else it stays in the browser.
export const DEV_USER_ID = "00000000-0000-4000-8000-00000000de01"; // supabase/seed.sql
const LOCAL_DB = Boolean(supabase) && /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(import.meta.env.VITE_SUPABASE_URL || "");

export function DevAuthProvider(props) {
  return LOCAL_DB ? <LocalDevAuth {...props} /> : <MemoryDevAuth {...props} />;
}

async function fetchProfile(session) {
  if (!session) return null;
  const { data, error } = await supabase.from("user_profiles").select("*").eq("id", session.user.id).maybeSingle();
  if (error) throw error;
  return data ?? null;
}

// A fresh token from the dev server (vite.config.js), set as the client's session.
async function startSession() {
  const res = await fetch("/__dev/token");
  if (!res.ok) throw new Error(`dev token: HTTP ${res.status}`);
  const { access_token } = await res.json();
  const { data, error } = await supabase.auth.setSession({ access_token, refresh_token: "dev" });
  if (error) throw error;
  return data.session;
}

function LocalDevAuth({ Context, children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      let s = null;
      let p = null;
      try {
        if (load().signedIn) { s = await startSession(); p = await fetchProfile(s); }
      } catch (e) {
        console.error("Dev sign-in failed. Is local Supabase running, and has `supabase db reset` seeded the dev user?", e);
        s = null;
      }
      if (!active) return;
      setSession(s); setProfile(p); setLoading(false);
    })();
    return () => { active = false; };
  }, []);

  const value = {
    session,
    profile,
    profileError: false,
    loading,
    restored,
    retryProfile: async () => {},
    signInWithGoogle: async () => {
      try {
        const s = await startSession();
        const p = await fetchProfile(s);
        const pending = Boolean(p?.deletion_requested_at);
        if (pending) await restoreAccount();
        setRestored(pending);
        save({ ...load(), signedIn: true });
        setSession(s); setProfile(p);
        return { error: null };
      } catch (e) {
        console.error("Dev sign-in failed. Is local Supabase running, and has `supabase db reset` seeded the dev user?", e);
        return { error: e };
      }
    },
    signOut: async () => {
      save({ ...load(), signedIn: false });
      await supabase.auth.signOut({ scope: "local" });
      setSession(null); setProfile(null);
      return { error: null };
    },
    deleteAccount: async () => {
      const at = await requestAccountDeletion();
      save({ ...load(), signedIn: false });
      await supabase.auth.signOut({ scope: "local" });
      setSession(null); setProfile(null);
      return at;
    },
    isUsernameTaken: usernameTaken,
    changeUsername: async (username) => {
      const { data, error } = await supabase.from("user_profiles").update({ username })
        .eq("id", session.user.id).select("id, username, username_changed_at").single();
      if (error) return error;
      setProfile(data);
      return null;
    },
    createProfile: async (username) => {
      const { error } = await supabase.from("user_profiles").insert({ id: session.user.id, username });
      if (error) return error;
      setProfile({ id: session.user.id, username });
      return null;
    },
  };

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

function MemoryDevAuth({ Context, children }) {
  const [state, setState] = useState(() => {
    const s = load();
    if (!s.userId) { s.userId = crypto.randomUUID(); save(s); }
    return s;
  });
  const update = (patch) => setState((prev) => { const next = { ...prev, ...patch }; save(next); return next; });

  const session = state.signedIn ? { user: { id: state.userId, email: "dev@localhost", user_metadata: { name: "dev" } } } : null;
  const profile = state.signedIn && state.username ? { id: state.userId, username: state.username, username_changed_at: state.usernameChangedAt || null } : null;

  const value = {
    session,
    profile,
    profileError: false,
    loading: false,
    restored: Boolean(state.restored),
    retryProfile: async () => {},
    signInWithGoogle: async () => { update({ signedIn: true, deleting: false, restored: Boolean(state.deleting) }); return { error: null }; },
    signOut: async () => { update({ signedIn: false, restored: false }); return { error: null }; },
    deleteAccount: async () => {
      update({ signedIn: false, deleting: true, restored: false });
      return Date.now() + DELETION_DAYS * 24 * 3600 * 1000;
    },
    isUsernameTaken: async (username) => {
      if (!supabase) return false;
      try { return await usernameTaken(username); } catch { return false; }
    },
    createProfile: async (username) => { update({ username }); return null; },
    changeUsername: async (username) => { update({ username, usernameChangedAt: new Date().toISOString() }); return null; },
  };

  return <Context.Provider value={value}>{children}</Context.Provider>;
}
