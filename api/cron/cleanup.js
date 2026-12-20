import { timingSafeEqual } from "node:crypto";
import { HttpError, handle, json, purge, removeKeys, rpc } from "../_lib/supabase.js";

const MAX_BATCHES = 10;
const BATCH = 500;

// The cleanups are independent: each runs even if another fails. A step only depends on its own
// earlier calls (orphans are listed, then removed). Any failure makes the response a 500, so the
// cron run shows as failed, with what did succeed still reported.
const STEPS = {
  stale_drafts: () => rpc("cleanup_stale_drafts", {}),
  purged_media: async () => {
    let purged = 0;
    for (let i = 0; i < MAX_BATCHES; i++) {
      const rows = await rpc("list_purgeable_media", { p_limit: BATCH });
      if (!rows?.length) break;
      purged += await purge(rows);
      if (rows.length < BATCH) break;
    }
    return purged;
  },
  orphans_removed: async () => {
    const orphans = await rpc("list_orphan_media_objects", {});
    return removeKeys((orphans ?? []).map((o) => o.name));
  },
  old_notifications: () => rpc("cleanup_notifications", {}),
};

export const GET = handle(async (request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new HttpError(500, "server_error", "CRON_SECRET is not set.");
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (given.length !== want.length || !timingSafeEqual(given, want)) throw new HttpError(401, "unauthorized", "Not allowed.");

  // One at a time, in the order they always ran, so the media steps never overlap.
  const result = {};
  const errors = {};
  for (const [name, run] of Object.entries(STEPS)) {
    try { result[name] = await run(); }
    catch (e) { console.error(`cleanup step ${name} failed`, e); errors[name] = e?.message || String(e); }
  }
  return Object.keys(errors).length ? json({ ...result, errors }, 500) : json(result);
});
