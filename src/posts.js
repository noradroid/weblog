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
    edited: Date.parse(row.updated_at) - Date.parse(row.created_at) > 1000,
    title: row.title,
    body: row.content ?? "",
    caption: row.caption ?? "",
    likes: row.stats?.like_count ?? 0,
    comments: row.stats?.comment_count ?? 0,
    items: media.map((m) => ({
      type: m.kind,
      src: mediaUrl(m.object_key),
      ...(m.kind === "video" ? { poster: mediaUrl(m.preview_key) } : {}),
    })),
  };
}

const POST_COLS = "id, user_id, type, status, title, content, caption, created_at, updated_at, author:user_profiles!posts_user_id_fkey(username), stats:post_stats(like_count, comment_count), post_media(kind, object_key, preview_key, sequence)";

// Newest posted posts. Unfinished uploads are left out until resuming them is built.
export async function fetchPosts(userId) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("posts")
    .select(POST_COLS)
    .eq("status", "posted")
    .order("created_at", { ascending: false })
    .limit(FEED_LIMIT);
  if (error) throw error;
  return data.map((row) => toPost(row, userId));
}

// Newest posted posts with one tag.
export async function fetchPostsByTag(tag, userId) {
  const { data, error } = await supabase
    .from("posts")
    .select(`${POST_COLS}, post_tags!inner(tag)`)
    .eq("post_tags.tag", tag)
    .eq("status", "posted")
    .order("created_at", { ascending: false })
    .limit(FEED_LIMIT);
  if (error) throw error;
  return data.map((row) => toPost(row, userId));
}

// Newest posted posts by one user, looked up by handle.
export async function fetchUserPosts(handle, userId) {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("posts")
    .select(POST_COLS.replace("user_profiles!posts_user_id_fkey(username)", "user_profiles!posts_user_id_fkey!inner(username)"))
    .eq("author.username", handle)
    .eq("status", "posted")
    .order("created_at", { ascending: false })
    .limit(FEED_LIMIT);
  if (error) throw error;
  return data.map((row) => toPost(row, userId));
}

// One posted post, or null when it doesn't exist, was deleted or isn't posted yet.
export async function fetchPost(id, userId) {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from("posts")
    .select(POST_COLS)
    .eq("id", id)
    .eq("status", "posted")
    .maybeSingle();
  if (error) throw error;
  return data ? toPost(data, userId) : null;
}

// Edits the words of a post. Tags follow from the new text (a database trigger).
export async function updatePost(id, { title, body, caption }) {
  const patch = { title };
  if (body !== undefined) patch.content = body;
  if (caption !== undefined) patch.caption = caption;
  const { data, error } = await supabase.from("posts").update(patch).eq("id", id).select("id").maybeSingle();
  if (error) throw error;
  if (!data) throw Object.assign(new Error("Post not found"), { code: "PT404" });
}

export async function createTextPost(userId, { title, body }) {
  const { data, error } = await supabase
    .from("posts")
    .insert({ user_id: userId, type: "text", status: "posted", title, content: body })
    .select("id, created_at")
    .single();
  if (error) throw error;
  return { id: data.id, createdAt: Date.parse(data.created_at) };
}
