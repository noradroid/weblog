import { supabase } from "./supabase.js";

// The Activity inbox. RLS scopes every call to the signed-in user, so none of them take a user id.
// Lines come from notification_feed, which groups likes on one post or comment into one line.
const PAGE = 50;
const COLS = "id, type, post_id, comment_id, actor_count, created_at, unread, "
  + "actor_username, post_title, post_content, post_caption, comment_text";

function toItem(row) {
  // The post is joined through its own RLS: all null when the reader can't see it.
  const hasPost = row.post_title != null || row.post_content != null || row.post_caption != null;
  return {
    id: row.id,
    type: row.type,
    actor: row.actor_username ?? "unknown",
    actorCount: row.actor_count,
    postId: row.post_id,
    commentId: row.comment_id,
    at: row.created_at, // as the database wrote it, for paging and marking read without rounding
    createdAt: Date.parse(row.created_at),
    unread: row.unread,
    post: hasPost ? { title: row.post_title, text: row.post_content || row.post_caption || "" } : null,
    commentText: row.comment_text,
  };
}

// Is anything unread? Asks for one row; the database stops at the first.
export async function hasUnread() {
  const { data, error } = await supabase.from("notifications").select("id").is("read_at", null).limit(1);
  if (error) throw error;
  return data.length > 0;
}

// Newest first, 50 lines at a time. before: the last item's `at` for the next page.
export async function fetchNotifications({ before } = {}) {
  let q = supabase.from("notification_feed").select(COLS).order("created_at", { ascending: false }).order("id").limit(PAGE);
  if (before) q = q.lt("created_at", before);
  const { data, error } = await q;
  if (error) throw error;
  return { items: data.map(toItem), more: data.length === PAGE };
}

// Marks everything up to the newest item on screen read, so nothing that arrived later is marked unseen.
export async function markAllRead(upTo) {
  const { error } = await supabase.from("notifications").update({ read_at: new Date().toISOString() })
    .is("read_at", null).lte("created_at", upTo);
  if (error) throw error;
}

// Which notifications you get. No row means all on. Comments and replies can't be turned off.
export const DEFAULT_NOTIFY = { likes: true, mentions: true, follows: true };

export async function fetchNotifySettings(userId) {
  const { data, error } = await supabase.from("user_notification_settings").select("likes, mentions, follows")
    .eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data || DEFAULT_NOTIFY;
}

// Saves one switch. The first save creates the row; the switches not sent keep their value (on, if new).
export async function saveNotifySetting(userId, key, on) {
  const { error } = await supabase.from("user_notification_settings").upsert({ user_id: userId, [key]: on });
  if (error) throw error;
}
