import { createClient } from "@supabase/supabase-js";

export const BUCKET = "media";

const url = process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SECRET_KEY;

export const admin = url && serviceKey
  ? createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

export const bucket = () => admin.storage.from(BUCKET);

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const json = (body, status = 200) => Response.json(body, { status });

const DB_ERRORS = {
  PT404: [404, "not_found"],
  PT409: [409, "not_uploaded"],
  PT429: [429, "limit_reached"],
  22023: [400, "invalid"],
  42501: [403, "forbidden"],
  23514: [400, "invalid"],
  "22P02": [400, "invalid"],
  22003: [400, "invalid"],
};

export function dbError(error) {
  const known = DB_ERRORS[error?.code];
  if (known) return new HttpError(known[0], known[1], error.message);
  console.error("database error", error);
  return new HttpError(500, "server_error", "Something went wrong.");
}

export async function rpc(fn, args) {
  const { data, error } = await admin.rpc(fn, args);
  if (error) throw dbError(error);
  return data;
}

export function handle(fn) {
  return async (request) => {
    try {
      if (!admin) throw new HttpError(500, "server_error", "Server is not configured.");
      return await fn(request);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: { code: e.code, message: e.message } }, e.status);
      console.error(e);
      return json({ error: { code: "server_error", message: "Something went wrong." } }, 500);
    }
  };
}

export async function requireUser(request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new HttpError(401, "unauthorized", "Sign in first.");
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) throw new HttpError(401, "unauthorized", "Sign in first.");
  return data.user;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const badRequest = (message) => new HttpError(400, "bad_request", message);

export async function readBody(request) {
  let body;
  try { body = await request.json(); } catch { throw badRequest("Body must be JSON."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest("Body must be a JSON object.");
  return body;
}

export function uuid(body, key) {
  const v = body[key];
  if (typeof v !== "string" || !UUID.test(v)) throw badRequest(`${key} must be a uuid.`);
  return v;
}

export async function objectInfo(key) {
  const { data, error } = await bucket().info(key);
  if (!error) return data;
  if (error.status === 404 || error.statusCode === "404" || error.code === "NoSuchKey") return null;
  console.error("info failed", key, error);
  throw new HttpError(500, "server_error", "Could not check the upload.");
}

async function signKey(key, skipExisting) {
  if (skipExisting && await objectInfo(key)) return null;
  const { data, error } = await bucket().createSignedUploadUrl(key);
  if (error) {
    console.error("sign failed", key, error);
    throw new HttpError(500, "server_error", "Could not prepare the upload.");
  }
  return data.token;
}

// skipExisting: a key already uploaded (but not confirmed) gets a null token; signing it would fail.
export async function signItem(row, { skipExisting = false } = {}) {
  const [upload_token, preview_upload_token] = await Promise.all([
    signKey(row.object_key, skipExisting), signKey(row.preview_key, skipExisting),
  ]);
  return {
    id: row.id,
    sequence: row.sequence,
    kind: row.kind,
    mime_type: row.mime_type,
    object_key: row.object_key,
    preview_key: row.preview_key,
    upload_token,
    preview_upload_token,
  };
}

export async function removeKeys(keys) {
  const list = [...new Set(keys.filter(Boolean))];
  for (let i = 0; i < list.length; i += 100) {
    const { error } = await bucket().remove(list.slice(i, i + 100));
    if (error) {
      console.error("remove failed", error);
      throw new HttpError(500, "server_error", "Could not delete the files.");
    }
  }
  return list.length;
}

export async function purge(rows) {
  if (!rows?.length) return 0;
  await removeKeys(rows.flatMap((r) => [r.object_key, r.preview_key]));
  await rpc("mark_media_purged", { p_ids: rows.map((r) => r.id) });
  return rows.length;
}

// One JSON line per user action that creates or changes something, for the Vercel logs.
export function logAction(action, user, details = {}) {
  console.info(JSON.stringify({ msg: "user_action", action, user_id: user.id, ...details, at: new Date().toISOString() }));
}

// Turns a verify_media result into an error response, or null when nothing is wrong.
// Rejected files are removed from the bucket first, so the same upload tokens can send them again.
export async function verifyFailure(user, result, details) {
  const list = (rows, reason) => rows.map((r) => (typeof r === "string" ? { id: r, reason } : { id: r.id, reason: r.reason }));
  if (result.rejected.length) {
    await removeKeys(result.rejected.flatMap((r) => [r.object_key, r.preview_key]));
    const media = list(result.rejected);
    logAction("media.reject", user, { ...details, media });
    const expired = media.some((m) => m.reason === "upload_expired");
    return json({
      error: expired
        ? { code: "upload_expired", message: "The upload link expired. Ask for a new one and upload again." }
        : { code: "upload_mismatch", message: "The uploaded file does not match what was declared. Upload it again." },
      media,
    }, 422);
  }
  if (result.missing.length) {
    return json({ error: { code: "not_uploaded", message: "Upload the file and its preview first." }, media: list(result.missing, "not_uploaded") }, 409);
  }
  return null;
}
