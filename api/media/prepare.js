import { badRequest, handle, json, logAction, readBody, requireUser, rpc, signItem } from "../_lib/supabase.js";

const str = (v, name) => {
  if (v != null && typeof v !== "string") throw badRequest(`${name} must be a string.`);
  return v ?? null;
};

export const POST = handle(async (request) => {
  const user = await requireUser(request);
  const body = await readBody(request);
  if (typeof body.type !== "string") throw badRequest("type is required.");
  if (!Array.isArray(body.media) || body.media.some((m) => !m || typeof m !== "object" || Array.isArray(m))) {
    throw badRequest("media must be an array of objects.");
  }
  if (body.tags != null && (!Array.isArray(body.tags) || body.tags.some((t) => typeof t !== "string"))) {
    throw badRequest("tags must be an array of strings.");
  }
  const result = await rpc("prepare_post", {
    p_user_id: user.id,
    p_type: body.type,
    p_title: str(body.title, "title"),
    p_caption: str(body.caption, "caption"),
    p_media: body.media,
    p_tags: body.tags ?? [],
  });
  try {
    const media = await Promise.all(result.media.map((row) => signItem(row)));
    logAction("post.prepare", user, { post_id: result.post_id, type: body.type, files: body.media.length, bytes: body.media.reduce((n, m) => n + (Number(m.size_bytes) || 0), 0) });
    return json({ post_id: result.post_id, media });
  } catch (e) {
    console.error("signing failed after prepare_post", result.post_id, e);
    return json({ error: { code: "server_error", message: "Could not prepare the upload." }, post_id: result.post_id }, 500);
  }
});
