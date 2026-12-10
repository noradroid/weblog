import { supabase } from "./supabase.js";

const BUCKET = "media";
const CONCURRENCY = 2;

export class UploadError extends Error {
  constructor(message, status = 0, code = "upload_failed", postId = null) {
    super(message);
    this.name = "UploadError";
    this.status = status;
    this.code = code;
    this.postId = postId;
  }
}

function client() {
  if (!supabase) throw new UploadError("Supabase is not configured, so media can't be uploaded.", 0, "no_supabase");
  return supabase;
}

const aborted = () => new DOMException("Aborted", "AbortError");

async function call(path, body) {
  const { data: { session } } = await client().auth.getSession();
  if (!session) throw new UploadError("Sign in to upload media.", 401, "no_session");
  const res = await fetch(`/api/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new UploadError(json.error?.message || `Request failed (${res.status})`, res.status, json.error?.code, json.post_id ?? null);
  return json;
}

export function mediaUrl(key) {
  return client().storage.from(BUCKET).getPublicUrl(key).data.publicUrl;
}

const isDuplicate = (e) =>
  e?.status === 409 || String(e?.statusCode) === "409" || /already exists|duplicate/i.test(e?.message || "");

// A Blob is sent as multipart, where Storage takes the content type from the blob itself.
// A null token means the file is already in the bucket (resumed draft): confirm checks it.
async function put(key, token, blob, contentType) {
  if (!token) return;
  const body = blob.type === contentType ? blob : new Blob([blob], { type: contentType });
  const { error } = await client().storage.from(BUCKET)
    .uploadToSignedUrl(key, token, body, { contentType, cacheControl: "31536000" });
  if (error && !isDuplicate(error)) throw new UploadError(error.message, error.status || 0, "storage_upload_failed");
}

const describe = (item) => ({
  kind: item.mime.startsWith("video/") ? "video" : "image",
  mime_type: item.mime,
  size_bytes: item.size,
  width: item.width,
  height: item.height,
  duration_seconds: item.duration ?? null,
  file_name: item.file?.name ?? null,
});

const previewType = (item) => item?.preview?.type || "image/webp";

const needsFiles = (row) => Boolean(row.upload_token || row.preview_upload_token);

async function uploadOne(row, item, signal) {
  if (signal?.aborted) throw aborted();
  if (needsFiles(row)) {
    if (!item) throw new UploadError(`No file for item ${row.sequence}.`, 0, "missing_file");
    if (row.preview_upload_token && !item.preview) throw new UploadError(`No preview for item ${row.sequence}.`, 0, "missing_preview");
  }
  await Promise.all([
    put(row.object_key, row.upload_token, item?.file, row.mime_type),
    put(row.preview_key, row.preview_upload_token, item?.preview, previewType(item)),
  ]);
  if (signal?.aborted) throw aborted();
  try {
    await call("media/confirm", { media_id: row.id });
  } catch (e) {
    // The server removed the bad objects. Without both tokens they can't be re-sent here; sign again.
    if (e.code !== "upload_mismatch" || signal?.aborted || !row.upload_token || !row.preview_upload_token || !item?.preview) throw e;
    // The server removed the bad objects; the same tokens can upload once more.
    await Promise.all([
      put(row.object_key, row.upload_token, item.file, row.mime_type),
      put(row.preview_key, row.preview_upload_token, item.preview, previewType(item)),
    ]);
    await call("media/confirm", { media_id: row.id });
  }
}

async function uploadAll(rows, itemFor, onProgress, signal) {
  let next = 0;
  let done = 0;
  let failed = false;
  onProgress?.({ done, total: rows.length });
  const worker = async () => {
    try {
      while (next < rows.length && !failed) {
        if (signal?.aborted) throw aborted();
        const row = rows[next++];
        await uploadOne(row, itemFor(row), signal);
        onProgress?.({ done: ++done, total: rows.length });
      }
    } catch (e) {
      failed = true;
      throw e;
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rows.length) }, worker));
}

export async function publishMediaPost({ type, title, caption, tags = [], items, onProgress, signal }) {
  if (signal?.aborted) throw aborted();
  const { post_id, media } = await call("media/prepare", { type, title, caption, tags, media: items.map(describe) });
  await uploadAll(media, (row) => items[row.sequence - 1], onProgress, signal);
  if (signal?.aborted) throw aborted();
  await call("media/finalize", { post_id });
  return { post_id };
}

// itemsBySequence: { [sequence]: media job result } for the files the composer still has.
export async function resumeMediaPost(postId, itemsBySequence, { onProgress, signal } = {}) {
  const { media } = await call("media/sign", { post_id: postId });
  await uploadAll(media, (row) => itemsBySequence[row.sequence], onProgress, signal);
  if (signal?.aborted) throw aborted();
  await call("media/finalize", { post_id: postId });
  return { post_id: postId };
}

export const discardMediaPost = (postId) => call("media/discard", { post_id: postId });
export const deletePost = (postId) => call("posts/delete", { post_id: postId });

export async function replaceMedia(mediaId, item, { signal } = {}) {
  const { media } = await call("media/replace", { media_id: mediaId, item: describe(item) });
  await uploadOne(media, item, signal);
  return media;
}

export const commitPostMedia = (postId) => call("media/commit", { post_id: postId });
