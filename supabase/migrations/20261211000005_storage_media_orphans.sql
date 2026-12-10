-- list_orphan_media_objects: files in the media bucket that no live post_media row points at.
-- The backstop for anything the normal flow misses, such as an upload that lands after its post
-- was discarded and purged (a signed upload URL stays valid for 2 hours). The cleanup cron removes
-- them through the Storage API. Read only: it never touches storage.objects itself.
-- p_min_age leaves uploads that are still in progress alone.
create function public.list_orphan_media_objects(
  p_min_age interval default interval '1 hour',
  p_limit   integer  default 1000
)
returns table (name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'media'
     and o.created_at < now() - p_min_age
     and not exists (select 1 from public.post_media m where m.object_key  = o.name and m.purged_at is null)
     and not exists (select 1 from public.post_media m where m.preview_key = o.name and m.purged_at is null)
   order by o.created_at
   limit p_limit;
$$;

revoke execute on function public.list_orphan_media_objects(interval, integer) from public, anon, authenticated;
grant execute on function public.list_orphan_media_objects(interval, integer) to service_role;
