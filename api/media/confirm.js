import { handle, json, logAction, readBody, requireUser, rpc, uuid, verifyFailure } from "../_lib/supabase.js";

// Checks one uploaded file (used when swapping a file in a posted post). New posts are checked in finalize.
export const POST = handle(async (request) => {
  const user = await requireUser(request);
  const mediaId = uuid(await readBody(request), "media_id");
  const result = await rpc("verify_media", { p_user_id: user.id, p_post_id: null, p_media_ids: [mediaId] });
  const failure = await verifyFailure(user, result, { media_id: mediaId });
  if (failure) return failure;
  if (result.confirmed.length) logAction("media.confirm", user, { media_id: mediaId });
  return json({ ok: true });
});
