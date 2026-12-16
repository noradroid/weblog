import React, { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "./supabase.js";
import { logAction } from "./log.js";
import { DEV_BYPASS, DevAuthProvider } from "./devAuth.jsx";

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

// Where to land after Google sends the user back. Kept for the round trip only.
const RETURN_KEY = "strayblog:return-to";

async function fetchProfile(session) {
  if (!session) return null;
  const { data, error } = await supabase
    .from("user_profiles")
    .select("id, username, username_changed_at")
    .eq("id", session.user.id)
    .maybeSingle();
  if (error) throw error;
  return data ?? null;
}

export function AuthProvider({ children }) {
  if (DEV_BYPASS) return <DevAuthProvider Context={AuthContext}>{children}</DevAuthProvider>;
  return <SupabaseAuthProvider>{children}</SupabaseAuthProvider>;
}

function SupabaseAuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  // The lookup failed, so a null profile doesn't mean the user has no handle.
  const [profileError, setProfileError] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    // detectSessionInUrl finishes the PKCE login on /auth/callback before this resolves.
    (async () => {
      let s = null;
      let p = null;
      let failed = false;
      try {
        ({ data: { session: s } } = await supabase.auth.getSession());
        p = await fetchProfile(s);
      } catch {
        failed = true;
      }
      if (!active) return;
      setSession(s);
      setProfile(p);
      setProfileError(failed);
      setLoading(false);
      if (window.location.pathname === "/auth/callback") {
        let to = "/";
        try { to = sessionStorage.getItem(RETURN_KEY) || "/"; sessionStorage.removeItem(RETURN_KEY); } catch { /* storage blocked */ }
        window.history.replaceState(null, "", to);
        // The app reads its route on popstate, so it picks up the page the user came from.
        window.dispatchEvent(new PopStateEvent("popstate"));
      }
    })();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === "INITIAL_SESSION" || event === "TOKEN_REFRESHED") return;
      setSession(next);
      if (!next) { setProfile(null); setProfileError(false); return; }
      // Not awaited here: supabase calls inside this callback can deadlock the client.
      setTimeout(async () => {
        try {
          const p = await fetchProfile(next);
          if (!active) return;
          setProfile(p);
          setProfileError(false);
        } catch {
          if (!active) return;
          // Keep the profile we have, unless it belongs to another account.
          setProfile((prev) => (prev?.id === next.user.id ? prev : null));
          setProfileError(true);
        }
      }, 0);
    });

    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  const value = {
    session,
    profile,
    profileError,
    loading,
    retryProfile: async () => {
      try {
        const p = await fetchProfile(session);
        setProfile(p);
        setProfileError(false);
      } catch { /* profileError stays set */ }
    },
    signInWithGoogle: () => {
      const here = window.location.pathname + window.location.search;
      try { if (here !== "/auth/callback") sessionStorage.setItem(RETURN_KEY, here); } catch { /* storage blocked */ }
      return supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}/auth/callback` },
      });
    },
    signOut: () => supabase.auth.signOut(),
    isUsernameTaken: async (username) => {
      const { data, error } = await supabase.from("user_profiles").select("id").eq("username", username).maybeSingle();
      if (error) throw error;
      return !!data;
    },
    // Returns an error (23505 taken, PT429 changed too recently, 23514 not allowed) or null.
    changeUsername: async (username) => {
      const from = profile?.username;
      const { data, error } = await supabase.from("user_profiles").update({ username })
        .eq("id", session.user.id).select("id, username, username_changed_at").single();
      if (error) return error;
      logAction("profile.rename", { from, to: username });
      setProfile(data);
      return null;
    },
    // Returns an error (e.g. code 23505 for a taken handle) or null on success.
    createProfile: async (username) => {
      const { error } = await supabase.from("user_profiles").insert({ id: session.user.id, username });
      if (error) {
        // 23505 is also what an existing profile row gives (same id), e.g. when the handle
        // was chosen in another tab. Use that one instead.
        if (error.code === "23505") {
          try {
            const existing = await fetchProfile(session);
            if (existing) { setProfile(existing); return null; }
          } catch { /* fall through */ }
        }
        return error;
      }
      logAction("profile.create", { username });
      setProfile({ id: session.user.id, username });
      return null;
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
