import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { createHmac } from "node:crypto";

// The secret every local Supabase signs its tokens with (shown by `supabase status`). Public, and
// only valid on a local stack.
const LOCAL_JWT_SECRET = "super-secret-jwt-token-with-at-least-32-characters-long";
const DEV_USER_ID = "00000000-0000-4000-8000-00000000de01"; // supabase/seed.sql

// Dev server only, and only against a local Supabase: GET /__dev/token returns a session token for
// the seeded dev user, so pretend sign-in gets a real session and the database accepts its writes.
function devToken(env) {
  const local = /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(env.VITE_SUPABASE_URL || "");
  return {
    name: "dev-token",
    apply: "serve",
    configureServer(server) {
      if (!local) return;
      server.middlewares.use("/__dev/token", (_req, res) => {
        const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
        const now = Math.floor(Date.now() / 1000);
        const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({
          sub: DEV_USER_ID, role: "authenticated", aud: "authenticated", email: "dev@localhost", iat: now, exp: now + 24 * 3600,
        })}`;
        const sig = createHmac("sha256", env.SUPABASE_LOCAL_JWT_SECRET || LOCAL_JWT_SECRET).update(body).digest("base64url");
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ access_token: `${body}.${sig}` }));
      });
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  if (command === "build") {
    if (env.VITE_SSO_ENABLED !== "true") {
      throw new Error("Builds need Google sign-in: set VITE_SSO_ENABLED=true. SSO can only be off on the dev server.");
    }
    const missing = ["VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY", "VITE_GOOGLE_CLIENT_ID"].filter((k) => !env[k]);
    if (missing.length) {
      throw new Error(`${missing.join(" and ")} not set. Builds need Supabase and Google sign-in: set ${missing.join(" and ")} in .env or Vercel's environment variables.`);
    }
  }
  return { plugins: [react(), devToken(env)] };
});
