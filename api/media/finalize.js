import { handle, json, logAction, readBody, requireUser, rpc, uuid, verifyFailure } from "../_lib/supabase.js";

// Checks every file of the post still waiting and publishes it, in one database call.
export const POST = handle(async (request) => {
  const user = await requireUser(request);
  const postId = uuid(await readBody(request), "post_id");
  const result = await rpc("verify_media", { p_user_id: user.id, p_post_id: postId, p_media_ids: null, p_finalize: true });
  const failure = await verifyFailure(user, result, { post_id: postId });
  if (failure) return failure;
  logAction("post.finalize", user, { post_id: postId, confirmed: result.confirmed.length });
  return json({ ok: true });
});
