import { supabase } from "./supabase.js";
import { call } from "./upload.js";

// Deleting an account hides it at once and queues it; the cleanup cron deletes it for good after
// DELETION_DAYS (database setting weblog.account_deletion_days). Signing in before then restores it.
export const DELETION_DAYS = 30;

// Is the handle in use, by an account waiting to be deleted too? (Those can't be read.)
export async function usernameTaken(username) {
  const { data, error } = await supabase.rpc("username_taken", { p_username: username });
  if (error) throw error;
  return data;
}

// Moves the user's files out of, or back into, the public bucket. The cron finishes what this
// doesn't, so a failure here isn't one for the user.
async function placeMedia() {
  try {
    for (let i = 0; i < 30; i++) if (!(await call("account/media", {})).remaining) return;
  } catch (e) { console.error("Couldn't move media", e); }
}

// Returns when the account will be deleted for good.
export async function requestAccountDeletion() {
  const { data, error } = await supabase.rpc("request_account_deletion");
  if (error) throw error;
  await placeMedia(); // needs the session, so before signing out
  return Date.parse(data);
}

export async function restoreAccount() {
  const { error } = await supabase.rpc("restore_account");
  if (error) throw error;
  await placeMedia();
}
