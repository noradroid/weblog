import { badRequest, handle, json, readBody, requireUser, rpc, signItem, uuid } from "../_lib/supabase.js";

export const POST = handle(async (request) => {
  const user = await requireUser(request);
  const body = await readBody(request);
  const mediaId = uuid(body, "media_id");
  if (!body.item || typeof body.item !== "object" || Array.isArray(body.item)) throw badRequest("item must be an object.");
  const row = await rpc("replace_media", { p_user_id: user.id, p_media_id: mediaId, p_item: body.item });
  return json({ media: await signItem(row) });
});
