import { supabase } from "./supabase.js";
import { logAction } from "./log.js";

// How a blog (/u/:handle) looks to everyone who visits it. Stored in user_blog_settings;
// a user without a row gets these defaults. Same limits as the checks in the database.
export const DEFAULT_BLOG = { name: null, description: null, layout: "grid", palette: "mist", effect: "none" };
export const NAME_MAX = 40;
export const DESCRIPTION_MAX = 300;

export const blogTitle = (blog, handle) => blog.name || `${handle}'s blog`;

// The blog's settings, or null when there is no account with that handle.
export async function fetchBlog(handle) {
  const { data, error } = await supabase
    .from("user_profiles")
    .select("id, settings:user_blog_settings(blog_name, description, layout, palette, effect)")
    .eq("username", handle)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const s = data.settings;
  return s ? { name: s.blog_name, description: s.description, layout: s.layout, palette: s.palette, effect: s.effect } : DEFAULT_BLOG;
}

// Returns the settings as stored.
export async function saveBlog(userId, { name, description, layout, palette, effect }) {
  const blog = {
    name: name.replace(/[\s\p{Cc}]+/gu, " ").trim() || null,
    description: description.trim() || null,
    layout,
    palette,
    effect,
  };
  const { error } = await supabase
    .from("user_blog_settings")
    .upsert({ user_id: userId, blog_name: blog.name, description: blog.description, layout, palette, effect });
  if (error) throw error;
  logAction("blog.save", { layout, palette, effect });
  return blog;
}
