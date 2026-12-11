import { supabase } from "./supabase.js";
import { mediaUrl } from "./upload.js";

// The composer calls a photo post "image"; the database calls it "photo".
export const toDbType = (format) => (format === "image" ? "photo" : format);
const toFormat = (type) => (type === "photo" ? "image" : type);

const FEED_LIMIT = 50;

function toPost(row, userId) {
  const media = (row.post_media || []).slice().sort((a, b) => a.sequence - b.sequence);
  return {
    id: row.id,
    remote: true,
    handle: row.author?.username ?? "unknown",
    mine: Boolean(userId) && row.user_id === userId,
    format: toFormat(row.type),
    status: row.status,
    createdAt: Date.parse(row.created_at),
    title: row.title,
    body: row.content ?? "",
    caption: row.caption ?? "",
    tags: row.tags || [],
    likes: row.stats?.like_count ?? 0,
    items: media.map((m) => ({
      type: m.kind,
      src: mediaUrl(m.object_key),
      ...(m.kind === "video" ? { poster: mediaUrl(m.preview_key) } : {}),
    })),
  };
}

// Newest posted posts. Unfinished uploads are left out until resuming them is built.
export async function fetchPosts(userId) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("posts")
    .select("id, user_id, type, status, title, content, caption, tags, created_at, author:user_profiles(username), stats:post_stats(like_count), post_media(kind, object_key, preview_key, sequence)")
    .eq("status", "posted")
    .order("created_at", { ascending: false })
    .limit(FEED_LIMIT);
  if (error) throw error;
  return data.map((row) => toPost(row, userId));
}

export async function createTextPost(userId, { title, body, tags }) {
  const { data, error } = await supabase
    .from("posts")
    .insert({ user_id: userId, type: "text", status: "posted", title, content: body, tags })
    .select("id, created_at")
    .single();
  if (error) throw error;
  return { id: data.id, createdAt: Date.parse(data.created_at) };
}
