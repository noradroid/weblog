-- The media bucket: every post_media file and its preview, at the keys add_media_item generates
-- (u/<user>/<post>/<media>.<ext> and ..._preview.webp).
--
-- Public: files are read at their public URL, so feeds need no signing.
-- No policies on storage.objects for this bucket, so a browser cannot upload, overwrite or delete
-- with its own JWT. Uploads only go through signed upload URLs that the Vercel functions create
-- with the service role, one per key, after prepare_post or replace_media has inserted the row.
--
-- Keep in step with add_media_item: file_size_limit = c_max_video, allowed_mime_types = its mime list.
-- Previews are WebP, or JPEG where the browser cannot encode WebP; both are in the list.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'media', 'media', true, 50 * 1024 * 1024,
  array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime']
)
on conflict (id) do update set
  public             = excluded.public,
  file_size_limit    = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
