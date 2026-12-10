import { handle, json, purge, readBody, requireUser, rpc, uuid } from "../_lib/supabase.js";

export const POST = handle(async (request) => {
  const user = await requireUser(request);
  const rows = await rpc("discard_pending_post", { p_user_id: user.id, p_post_id: uuid(await readBody(request), "post_id") });
  await purge(rows);
  return json({ ok: true });
});
