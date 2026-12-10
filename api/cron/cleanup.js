import { timingSafeEqual } from "node:crypto";
import { HttpError, handle, json, purge, removeKeys, rpc } from "../_lib/supabase.js";

const MAX_BATCHES = 10;
const BATCH = 500;

export const GET = handle(async (request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new HttpError(500, "server_error", "CRON_SECRET is not set.");
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (given.length !== want.length || !timingSafeEqual(given, want)) throw new HttpError(401, "unauthorized", "Not allowed.");

  const staleDrafts = await rpc("cleanup_stale_drafts", {});
  let purged = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const rows = await rpc("list_purgeable_media", { p_limit: BATCH });
    if (!rows?.length) break;
    purged += await purge(rows);
    if (rows.length < BATCH) break;
  }
  const orphans = await rpc("list_orphan_media_objects", {});
  const orphansRemoved = await removeKeys((orphans ?? []).map((o) => o.name));
  return json({ stale_drafts: staleDrafts, purged_media: purged, orphans_removed: orphansRemoved });
});
