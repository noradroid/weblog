import { handle, json, logAction, placeMedia, requireUser } from "../_lib/supabase.js";

// Called after the user deletes or restores their account: hides or brings back their files. The
// database decides which from the account's state, so the caller can't choose. Call it again while
// remaining is true; the cleanup cron finishes whatever is left.
export const POST = handle(async (request) => {
  const user = await requireUser(request);
  const result = await placeMedia({ userId: user.id });
  logAction("account.media", user, result);
  return json(result);
});
