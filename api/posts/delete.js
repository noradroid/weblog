import { handle, json, logAction, purge, readBody, requireUser, rpc, uuid } from "../_lib/supabase.js";

export const POST = handle(async (request) => {
  const user = await requireUser(request);
  const postId = uuid(await readBody(request), "post_id");
  const rows = await rpc("delete_media_post", { p_user_id: user.id, p_post_id: postId });
  await purge(rows);
  logAction("post.delete", user, { post_id: postId, files_removed: rows.length });
  return json({ ok: true });
});
