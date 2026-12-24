import { supabase } from "./supabase.js";
import { forPost, LISTED } from "./posts.js";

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
  const { data, error } = await forPost(supabase.from("comments").select(COMMENT_COLS)
    .eq("post_id", postId).order("created_at", { ascending: true }), postId);
  if (error) throw error;
  const list = data.map((row) => toComment(row, userId));
  // A comment by someone whose account is being deleted isn't returned. If others replied to it, a
  // blank one keeps its place.
  const seen = new Set(list.map((c) => c.id));
  for (const c of [...list]) {
    if (!c.parent || seen.has(c.parent)) continue;
    seen.add(c.parent);
    list.push({ id: c.parent, handle: "unknown", mine: false, parent: null, text: "", createdAt: c.createdAt, likes: 0, edited: false, deleted: true, liked: false });
  }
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
  const { data, error } = await forPost(supabase.from("comments")
    .insert({ user_id: userId, post_id: postId, parent_comment_id: parent, comment: text })
    .select(COMMENT_COLS).single(), postId);
  if (error) throw error;
  return toComment(data, userId);
}

// postId: the comment's post. An update only reaches rows the caller can read, so a comment on an
// unlisted post needs the header, and no row back means the comment (or its post) isn't there.
export async function editComment(id, text, postId) {
  const { data, error } = await forPost(supabase.from("comments").update({ comment: text }).eq("id", id)
    .select("id").maybeSingle(), postId);
  if (error) throw error;
  if (!data) throw Object.assign(new Error("Comment not found"), { code: "PT404" });
}

export async function deleteComment(id) {
  const { error } = await supabase.rpc("delete_comment", { p_comment_id: id });
  if (error) throw error;
}

// postId: the post the like is on (for a comment like, the comment's post), so likes on an
// unlisted post opened by its link are allowed.
async function setLike(table, key, userId, id, on, postId) {
  const q = on
    ? supabase.from(table).insert({ user_id: userId, [key]: id })
    : supabase.from(table).delete().eq("user_id", userId).eq(key, id);
  const { error } = await (postId ? forPost(q, postId) : q);
  // Liking twice (23505) already has the result the user wanted.
  if (error && error.code !== "23505") throw error;
}

export const likePost = (userId, postId, on) => setLike("post_user_likes", "post_id", userId, postId, on, postId);
export const likeComment = (userId, commentId, on, postId) => setLike("comment_user_likes", "comment_id", userId, commentId, on, postId);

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

// Who the user follows and who follows them, as handles. Friends are in both sets.
export async function fetchFollows(userId) {
  const [out, inc] = await Promise.all([
    supabase.from("user_connections").select("other:user_profiles!user_connections_user_b_id_fkey(username)")
      .eq("user_a_id", userId).eq("relationship", "follows"),
    supabase.from("user_connections").select("other:user_profiles!user_connections_user_a_id_fkey(username)")
      .eq("user_b_id", userId).eq("relationship", "follows"),
  ]);
  if (out.error) throw out.error;
  if (inc.error) throw inc.error;
  const handles = (rows) => new Set(rows.map((r) => r.other?.username).filter(Boolean));
  return { following: handles(out.data), followers: handles(inc.data) };
}

// Follow or unfollow someone by handle. Following twice or unfollowing someone you don't follow is a no-op.
export async function setFollow(userId, handle, on) {
  const { data: other, error: lookup } = await supabase.from("user_profiles").select("id").eq("username", handle).maybeSingle();
  if (lookup) throw lookup;
  if (!other) throw Object.assign(new Error(`No account called @${handle}`), { code: "PT404" });
  const q = on
    ? supabase.from("user_connections").insert({ user_a_id: userId, user_b_id: other.id, relationship: "follows" })
    : supabase.from("user_connections").delete().eq("user_a_id", userId).eq("user_b_id", other.id).eq("relationship", "follows");
  const { error } = await q;
  if (error && !(on && error.code === "23505")) throw error;
}

// Public and friends posts per tag, for Topics (the same posts a tag page lists).
export async function fetchTagCounts(tags) {
  const counts = await Promise.all(tags.map(async (t) => {
    const { count, error } = await supabase.from("post_tags").select("post_id, posts!inner(status, visibility)", { count: "exact", head: true })
      .eq("tag", t).eq("posts.status", "posted").in("posts.visibility", LISTED);
    if (error) throw error;
    return [t, count ?? 0];
  }));
  return Object.fromEntries(counts);
}
