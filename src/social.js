import { supabase } from "./supabase.js";

const COMMENT_COLS = "id, parent_comment_id, user_id, comment, like_count, created_at, updated_at, deleted_at, author:user_profiles!comments_user_id_fkey(username)";

function toComment(row, userId) {
  return {
    id: row.id,
    handle: row.author?.username ?? "unknown",
    mine: Boolean(userId) && row.user_id === userId,
    parent: row.parent_comment_id,
    text: row.comment,
    createdAt: Date.parse(row.created_at),
    likes: row.like_count,
    edited: !row.deleted_at && row.updated_at !== row.created_at,
    deleted: Boolean(row.deleted_at),
    liked: false,
  };
}

// A post's comments, oldest first, with the ones the caller liked marked.
export async function fetchComments(postId, userId) {
  const { data, error } = await supabase.from("comments").select(COMMENT_COLS)
    .eq("post_id", postId).order("created_at", { ascending: true });
  if (error) throw error;
  const list = data.map((row) => toComment(row, userId));
  if (userId && list.length) {
    const { data: likes, error: e2 } = await supabase.from("comment_user_likes").select("comment_id")
      .eq("user_id", userId).in("comment_id", list.map((c) => c.id));
    if (e2) throw e2;
    const ids = new Set(likes.map((l) => l.comment_id));
    for (const c of list) c.liked = ids.has(c.id);
  }
  return list;
}

export async function addComment(userId, postId, text, parent = null) {
  const { data, error } = await supabase.from("comments")
    .insert({ user_id: userId, post_id: postId, parent_comment_id: parent, comment: text })
    .select(COMMENT_COLS).single();
  if (error) throw error;
  return toComment(data, userId);
}

export async function editComment(id, text) {
  const { error } = await supabase.from("comments").update({ comment: text }).eq("id", id);
  if (error) throw error;
}

export async function deleteComment(id) {
  const { error } = await supabase.rpc("delete_comment", { p_comment_id: id });
  if (error) throw error;
}

async function setLike(table, key, userId, id, on) {
  const q = on
    ? supabase.from(table).insert({ user_id: userId, [key]: id })
    : supabase.from(table).delete().eq("user_id", userId).eq(key, id);
  const { error } = await q;
  // Liking twice (23505) already has the result the user wanted.
  if (error && error.code !== "23505") throw error;
}

export const likePost = (userId, postId, on) => setLike("post_user_likes", "post_id", userId, postId, on);
export const likeComment = (userId, commentId, on) => setLike("comment_user_likes", "comment_id", userId, commentId, on);

// Which of these posts the caller has liked.
export async function fetchLikedPosts(userId, postIds) {
  if (!postIds.length) return new Set();
  const { data, error } = await supabase.from("post_user_likes").select("post_id")
    .eq("user_id", userId).in("post_id", postIds);
  if (error) throw error;
  return new Set(data.map((l) => l.post_id));
}

export async function fetchTagSubs(userId) {
  const { data, error } = await supabase.from("user_tag_subscriptions").select("tag").eq("user_id", userId);
  if (error) throw error;
  return new Set(data.map((s) => s.tag));
}

export async function setTagSub(userId, tag, on) {
  const q = on
    ? supabase.from("user_tag_subscriptions").insert({ user_id: userId, tag })
    : supabase.from("user_tag_subscriptions").delete().eq("user_id", userId).eq("tag", tag);
  const { error } = await q;
  if (error && error.code !== "23505") throw error;
}

// Posted posts per tag, for Topics.
export async function fetchTagCounts(tags) {
  const counts = await Promise.all(tags.map(async (t) => {
    const { count, error } = await supabase.from("post_tags").select("post_id, posts!inner(status)", { count: "exact", head: true })
      .eq("tag", t).eq("posts.status", "posted");
    if (error) throw error;
    return [t, count ?? 0];
  }));
  return Object.fromEntries(counts);
}
