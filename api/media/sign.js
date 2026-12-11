import { HttpError, admin, dbError, handle, json, logAction, readBody, requireUser, signItem, uuid } from "../_lib/supabase.js";

export const POST = handle(async (request) => {
  const user = await requireUser(request);
  const postId = uuid(await readBody(request), "post_id");
  const { data: post, error: postError } = await admin.from("posts").select("id")
    .eq("id", postId).eq("user_id", user.id).is("deleted_at", null).maybeSingle();
  if (postError) throw dbError(postError);
  if (!post) throw new HttpError(404, "not_found", "post not found");
  const { data: rows, error } = await admin.from("post_media")
    .select("id, sequence, kind, mime_type, object_key, preview_key")
    .eq("post_id", postId).is("deleted_at", null).is("uploaded_at", null).is("purged_at", null)
    .order("sequence");
  if (error) throw dbError(error);
  if (rows.length) {
    const { error: stampError } = await admin.from("post_media")
      .update({ upload_signed_at: new Date().toISOString() }).in("id", rows.map((r) => r.id));
    if (stampError) throw dbError(stampError);
  }
  const media = await Promise.all(rows.map((row) => signItem(row, { skipExisting: true })));
  logAction("post.resign", user, { post_id: postId, files: rows.length });
  return json({ media });
});
