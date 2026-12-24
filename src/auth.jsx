import React, { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "./supabase.js";
import { logAction } from "./log.js";
import { requestAccountDeletion, restoreAccount, usernameTaken } from "./account.js";
import { DEV_BYPASS, DevAuthProvider } from "./devAuth.jsx";

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

// Where to land after Google sends the user back. Kept for the round trip only.
const RETURN_KEY = "strayblog:return-to";

// Google sign-in straight to Google (no Supabase redirect), so Google's page names this site, not
// the Supabase project. Google returns an ID token in the URL fragment; Supabase checks it with
// signInWithIdToken.
const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID;
const GOOGLE_KEY = "strayblog:google";
const CALLBACK = "/auth/callback";
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const rand = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

async function googleRedirect() {
  const nonce = rand();
  const state = rand();
  sessionStorage.setItem(GOOGLE_KEY, JSON.stringify({ nonce, state }));
  const q = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: window.location.origin + CALLBACK,
    response_type: "id_token",
    scope: "openid email profile",
    nonce: await sha256(nonce),
    state,
    prompt: "select_account",
  });
  window.location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + q);
  return { error: null };
}

// Finishes a direct Google sign-in on /auth/callback. Returns { error: message } or { fresh: true },
// or {} when there was nothing to finish.
async function googleReturn() {
  if (window.location.pathname !== CALLBACK) return {};
  const h = new URLSearchParams(window.location.hash.slice(1));
  if (!h.has("id_token") && !h.has("error")) return {};
  // Keep the token out of the address bar and history.
  window.history.replaceState(null, "", CALLBACK);
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(GOOGLE_KEY)) || {}; sessionStorage.removeItem(GOOGLE_KEY); } catch { /* storage blocked */ }
  if (h.has("error")) return h.get("error") === "access_denied" ? {} : { error: "Sign-in failed. Try again." };
  if (!saved.state || h.get("state") !== saved.state) return { error: "Sign-in failed. Start again from this tab." };
  const { error } = await supabase.auth.signInWithIdToken({ provider: "google", token: h.get("id_token"), nonce: saved.nonce });
  return error ? { error: "Sign-in failed. Try again." } : { fresh: true };
}

// Every column, so a sign-in doesn't fail while a migration that adds one is still being applied.
async function fetchProfile(session) {
  if (!session) return null;
  const { data, error } = await supabase
    .from("user_profiles")
    .select("*")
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
  const [signInError, setSignInError] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const [restored, setRestored] = useState(false); // this sign-in cancelled a pending account deletion

  useEffect(() => {
    let active = true;

    // googleReturn finishes the sign-in on /auth/callback.
    (async () => {
      let s = null;
      let p = null;
      let failed = false;
      try {
        const { error: err, fresh } = await googleReturn();
        if (active && err) setSignInError(err);
        ({ data: { session: s } } = await supabase.auth.getSession());
        p = await fetchProfile(s);
        // Signing in brings back an account that is waiting to be deleted. A session left over from
        // before the deletion doesn't: it ends here.
        if (p?.deletion_requested_at) {
          let back = false;
          if (fresh) {
            setRestoring(true);
            try {
              await restoreAccount();
              logAction("account.restore");
              back = true;
            } catch (e) {
              console.error("Couldn't restore the account", e);
              if (active) setSignInError("Sign-in failed. Try again.");
            }
          }
          if (back) { p = { ...p, deletion_requested_at: null }; setRestored(true); }
          else {
            await supabase.auth.signOut({ scope: "local" });
            // The page may have loaded the user's own posts with that session already.
            if (!fresh) { window.location.reload(); return; }
            s = null; p = null;
          }
        }
      } catch {
        failed = true;
      }
      if (!active) return;
      setSession(s);
      setProfile(p);
      setProfileError(failed);
      setLoading(false);
      if (window.location.pathname === CALLBACK) {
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
    signInError,
    restoring,
    restored,
    retryProfile: async () => {
      try {
        const p = await fetchProfile(session);
        setProfile(p);
        setProfileError(false);
      } catch { /* profileError stays set */ }
    },
    signInWithGoogle: () => {
      const here = window.location.pathname + window.location.search;
      try { if (here !== CALLBACK) sessionStorage.setItem(RETURN_KEY, here); } catch { /* storage blocked */ }
      setSignInError(null);
      return googleRedirect();
    },
    signOut: () => supabase.auth.signOut(),
    // Signs out on every device. Returns when the account will be deleted for good.
    deleteAccount: async () => {
      const at = await requestAccountDeletion();
      logAction("account.delete", { until: new Date(at).toISOString() });
      const { error } = await supabase.auth.signOut();
      if (error) await supabase.auth.signOut({ scope: "local" });
      return at;
    },
    isUsernameTaken: usernameTaken,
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
