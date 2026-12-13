import { useSyncExternalStore } from "react";
import { supabase } from "./supabase.js";

// Site-wide flags from public.feature_flags. Until they load (or without Supabase) every flag
// reads as its fallback here. A disabled flag reads as its default_value.
const FALLBACK = { dev_mode: false, show_seed_content: false };

let flags = { ...FALLBACK };
const listeners = new Set();

async function load() {
  if (!supabase) return;
  const { data, error } = await supabase.from("feature_flags").select("feature_flag, value, default_value, enabled");
  if (error) { console.warn("Couldn't load feature flags", error); return; }
  flags = { ...FALLBACK, ...Object.fromEntries(data.map((f) => [f.feature_flag, f.enabled ? f.value : f.default_value])) };
  listeners.forEach((l) => l());
}
load();

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export const getFlag = (name) => flags[name];

export const useFlag = (name) => useSyncExternalStore(subscribe, () => flags[name]);
