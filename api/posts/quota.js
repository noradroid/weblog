import { admin, dbError, handle, json, requireUser } from "../_lib/supabase.js";

// Same limit and day boundary as the posts_enforce_daily_limit trigger: DAILY_POSTS per Singapore calendar day,
// deleted posts included. DAILY_POST_LIMIT must match the database setting weblog.daily_post_limit.
const DAILY_POSTS = Number(process.env.DAILY_POST_LIMIT) > 0 ? Number(process.env.DAILY_POST_LIMIT) : 4;
const SGT_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const GET = handle(async (request) => {
  const user = await requireUser(request);
  const dayStart = Math.floor((Date.now() + SGT_MS) / DAY_MS) * DAY_MS - SGT_MS;
  const { count, error } = await admin.from("posts").select("id", { count: "exact", head: true })
    .eq("user_id", user.id).gte("created_at", new Date(dayStart).toISOString());
  if (error) throw dbError(error);
  return json({ limit: DAILY_POSTS, used: count, remaining: Math.max(0, DAILY_POSTS - count), resets_at: new Date(dayStart + DAY_MS).toISOString() });
});
