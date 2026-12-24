import { supabase } from "./supabase.js";

const BUCKET = "media";
const CONCURRENCY = 2;

export class UploadError extends Error {
  constructor(message, status = 0, code = "upload_failed", postId = null, media = []) {
    super(message);
    this.name = "UploadError";
    this.status = status;
    this.code = code;
    this.postId = postId;
    this.media = media; // [{ id, reason }] for the files the server checked and refused
  }
}

function client() {
  if (!supabase) throw new UploadError("Supabase is not configured, so media can't be uploaded.", 0, "no_supabase");
  return supabase;
}

const aborted = () => new DOMException("Aborted", "AbortError");

export async function call(path, body, method = "POST") {
  const { data: { session } } = await client().auth.getSession();
  if (!session) throw new UploadError("Sign in to upload media.", 401, "no_session");
  const res = await fetch(`/api/${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
    body: method === "GET" ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new UploadError(json.error?.message || `Request failed (${res.status})`, res.status, json.error?.code, json.post_id ?? null, json.media ?? []);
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

// Sends a file and its preview. The server checks them later, in confirm or finalize.
async function send(row, item, signal) {
  if (signal?.aborted) throw aborted();
  if (needsFiles(row)) {
    if (!item) throw new UploadError(`No file for item ${row.sequence}.`, 0, "missing_file");
    if (row.preview_upload_token && !item.preview) throw new UploadError(`No preview for item ${row.sequence}.`, 0, "missing_preview");
  }
  await Promise.all([
    put(row.object_key, row.upload_token, item?.file, row.mime_type),
    put(row.preview_key, row.preview_upload_token, item?.preview, previewType(item)),
  ]);
}

// Sends one file and checks it straight away: used for swapping a file in a posted post.
async function uploadOne(row, item, signal) {
  await send(row, item, signal);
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
        await send(row, itemFor(row), signal);
        onProgress?.({ done: ++done, total: rows.length });
      }
    } catch (e) {
      failed = true;
      throw e;
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rows.length) }, worker));
}

// Finalize checks every file at once and publishes the post. Files it refuses as not matching were
// removed by the server, and the same tokens can upload them once more, so they are re-sent one time.
async function finalize(postId, rows, itemFor, signal) {
  if (signal?.aborted) throw aborted();
  try {
    await call("media/finalize", { post_id: postId });
  } catch (e) {
    if (e.code !== "upload_mismatch" || signal?.aborted || !e.media.length) throw e;
    const bad = new Set(e.media.map((m) => m.id));
    const again = rows.filter((r) => bad.has(r.id));
    if (again.length !== bad.size || again.some((r) => !r.upload_token || !r.preview_upload_token || !itemFor(r)?.preview)) throw e;
    await Promise.all(again.map((r) => send(r, itemFor(r), signal)));
    if (signal?.aborted) throw aborted();
    await call("media/finalize", { post_id: postId });
  }
}

// content: a text post's text (type "text", images only), placing each image with ![caption](media:N).
export async function publishMediaPost({ type, title, caption, content = null, visibility = "public", items, onProgress, signal }) {
  if (signal?.aborted) throw aborted();
  const { post_id, media } = await call("media/prepare", { type, title, caption, content, visibility, media: items.map(describe) });
  const itemFor = (row) => items[row.sequence - 1];
  await uploadAll(media, itemFor, onProgress, signal);
  await finalize(post_id, media, itemFor, signal);
  return { post_id };
}

// itemsBySequence: { [sequence]: media job result } for the files the composer still has.
export async function resumeMediaPost(postId, itemsBySequence, { onProgress, signal } = {}) {
  const { media } = await call("media/sign", { post_id: postId });
  const itemFor = (row) => itemsBySequence[row.sequence];
  await uploadAll(media, itemFor, onProgress, signal);
  await finalize(postId, media, itemFor, signal);
  return { post_id: postId };
}

export const discardMediaPost = (postId) => call("media/discard", { post_id: postId });
export const deletePost = (postId) => call("posts/delete", { post_id: postId });
export const fetchQuota = () => call("posts/quota", undefined, "GET");

export async function replaceMedia(mediaId, item, { signal } = {}) {
  const { media } = await call("media/replace", { media_id: mediaId, item: describe(item) });
  await uploadOne(media, item, signal);
  return media;
}

export const commitPostMedia = (postId) => call("media/commit", { post_id: postId });
