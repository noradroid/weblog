import { timingSafeEqual } from "node:crypto";
import { HIDDEN, HttpError, handle, json, placeMedia, purge, removeKeys, rpc } from "../_lib/supabase.js";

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
  // Accounts whose 30 days are up. One that fails doesn't stop the others. Files left behind by a
  // failed removal have no row any more, so the next two steps pick them up.
  deleted_accounts: async () => {
    const due = await rpc("list_accounts_to_delete", {});
    let deleted = 0;
    let failed = 0;
    for (const { user_id } of due ?? []) {
      try {
        const files = await rpc("delete_account", { p_user_id: user_id });
        if (!files) continue; // restored since it was listed
        deleted += 1;
        const keys = files.flatMap((f) => [f.object_key, f.preview_key]);
        await removeKeys(keys, HIDDEN);
        await removeKeys(keys);
      } catch (e) { console.error("deleting an account failed", user_id, e); failed += 1; }
    }
    if (failed) throw new Error(`${failed} account(s) failed, ${deleted} deleted`);
    return deleted;
  },
  // Files of deleted or restored accounts that api/account/media didn't get to.
  placed_media: async () => (await placeMedia()).moved,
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
