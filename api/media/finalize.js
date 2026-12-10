import { handle, json, readBody, requireUser, rpc, uuid } from "../_lib/supabase.js";

export const POST = handle(async (request) => {
  const user = await requireUser(request);
  await rpc("finalize_post", { p_user_id: user.id, p_post_id: uuid(await readBody(request), "post_id") });
  return json({ ok: true });
});
