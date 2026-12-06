import React, { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "./supabase.js";

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

async function fetchProfile(session) {
  if (!session) return null;
  const { data } = await supabase
    .from("user_profiles")
    .select("id, username")
    .eq("id", session.user.id)
    .maybeSingle();
  return data ?? null;
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    // detectSessionInUrl finishes the PKCE login on /auth/callback before this resolves.
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      const p = await fetchProfile(session);
      if (!active) return;
      setSession(session);
      setProfile(p);
      setLoading(false);
      if (window.location.pathname === "/auth/callback") window.history.replaceState(null, "", "/");
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === "INITIAL_SESSION" || event === "TOKEN_REFRESHED") return;
      setSession(next);
      // Not awaited here: supabase calls inside this callback can deadlock the client.
      setTimeout(async () => {
        const p = await fetchProfile(next);
        if (active) setProfile(p);
      }, 0);
    });

    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  const value = {
    session,
    profile,
    loading,
    signInWithGoogle: () =>
      supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: `${window.location.origin}/auth/callback` },
      }),
    signOut: () => supabase.auth.signOut(),
    isUsernameTaken: async (username) => {
      const { data } = await supabase.from("user_profiles").select("id").eq("username", username).maybeSingle();
      return !!data;
    },
    // Returns an error (e.g. code 23505 for a taken handle) or null on success.
    createProfile: async (username) => {
      const { error } = await supabase.from("user_profiles").insert({ id: session.user.id, username });
      if (error) return error;
      setProfile({ id: session.user.id, username });
      return null;
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
