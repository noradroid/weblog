import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  if (command === "build") {
    if (env.VITE_SSO_ENABLED !== "true") {
      throw new Error("Builds need Google sign-in: set VITE_SSO_ENABLED=true. SSO can only be off on the dev server.");
    }
    const missing = ["VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY"].filter((k) => !env[k]);
    if (missing.length) {
      throw new Error(`${missing.join(" and ")} not set. Builds need Supabase: set ${missing.join(" and ")} in .env or Vercel's environment variables.`);
    }
  }
  return { plugins: [react()] };
});
