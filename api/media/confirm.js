import { HttpError, admin, dbError, handle, json, objectInfo, readBody, removeKeys, requireUser, rpc, uuid } from "../_lib/supabase.js";

const PREVIEW_TYPES = ["image/webp", "image/jpeg"];
const MAX_PREVIEW = 2 * 1024 * 1024;
const UPLOAD_WINDOW_MS = 60 * 60 * 1000;

const baseType = (t) => (t || "").split(";")[0].trim().toLowerCase();

export const POST = handle(async (request) => {
  const user = await requireUser(request);
  const mediaId = uuid(await readBody(request), "media_id");
  const { data: row, error } = await admin.from("post_media")
    .select("id, object_key, preview_key, mime_type, size_bytes, upload_signed_at, uploaded_at, posts!inner(user_id, deleted_at)")
    .eq("id", mediaId).eq("posts.user_id", user.id).is("posts.deleted_at", null).is("deleted_at", null)
    .maybeSingle();
  if (error) throw dbError(error);
  if (!row) throw new HttpError(404, "not_found", "media not found");
  if (row.uploaded_at) return json({ ok: true });

  const [file, preview] = await Promise.all([objectInfo(row.object_key), objectInfo(row.preview_key)]);
  if (!file || !preview) throw new HttpError(409, "not_uploaded", "Upload the file and its preview first.");
  const deadline = Date.parse(row.upload_signed_at) + UPLOAD_WINDOW_MS;
  if ([file, preview].some((o) => Date.parse(o.createdAt) > deadline)) {
    await removeKeys([row.object_key, row.preview_key]);
    throw new HttpError(422, "upload_expired", "The upload link expired. Ask for a new one and upload again.");
  }
  if (Number(file.size) !== Number(row.size_bytes)
      || baseType(file.contentType) !== row.mime_type
      || !PREVIEW_TYPES.includes(baseType(preview.contentType))
      || Number(preview.size) > MAX_PREVIEW) {
    await removeKeys([row.object_key, row.preview_key]);
    throw new HttpError(422, "upload_mismatch", "The uploaded file does not match what was declared. Upload it again.");
  }
  await rpc("confirm_media", { p_user_id: user.id, p_media_id: mediaId });
  return json({ ok: true });
});
