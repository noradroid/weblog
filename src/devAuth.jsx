import React, { useState } from "react";
import { supabase } from "./supabase.js";

export const SSO_ENABLED = import.meta.env.VITE_SSO_ENABLED === "true";
export const DEV_BYPASS = import.meta.env.DEV && !SSO_ENABLED;

const KEY = "strayblog:dev-auth";

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function save(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage blocked */ }
}

export function DevAuthProvider({ Context, children }) {
  const [state, setState] = useState(() => {
    const s = load();
    if (!s.userId) { s.userId = crypto.randomUUID(); save(s); }
    return s;
  });
  const update = (patch) => setState((prev) => { const next = { ...prev, ...patch }; save(next); return next; });

  const session = state.signedIn ? { user: { id: state.userId, email: "dev@localhost", user_metadata: { name: "dev" } } } : null;
  const profile = state.signedIn && state.username ? { id: state.userId, username: state.username } : null;

  const value = {
    session,
    profile,
    profileError: false,
    loading: false,
    retryProfile: async () => {},
    signInWithGoogle: async () => { update({ signedIn: true }); return { error: null }; },
    signOut: async () => { update({ signedIn: false }); return { error: null }; },
    isUsernameTaken: async (username) => {
      if (!supabase) return false;
      const { data, error } = await supabase.from("user_profiles").select("id").eq("username", username).maybeSingle();
      if (error) return false;
      return !!data;
    },
    createProfile: async (username) => { update({ username }); return null; },
  };

  return <Context.Provider value={value}>{children}</Context.Provider>;
}
