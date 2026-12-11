-- verify_media: check uploaded files in one database call, from the size and content type Storage keeps
-- in storage.objects.metadata, instead of one Storage API request per file and preview.
--
-- Give p_media_ids (media/confirm, one file) or p_post_id (media/finalize, every file of the post still
-- waiting), not both. Matching files are marked uploaded. Present but wrong files come back as rejected,
-- with their keys: SQL cannot delete Storage objects, so the caller removes them from the bucket.
-- Files with nothing in the bucket yet come back as missing. With p_finalize, a post whose files are all
-- uploaded is published by finalize_post in the same call. Safe to call twice.
--
-- Same checks the confirm endpoint made: file size and content type as declared, preview WebP or JPEG
-- and at most 2 MiB, both uploaded within an hour of upload_signed_at.
create function public.verify_media(
  p_user_id   uuid,
  p_post_id   uuid,
  p_media_ids uuid[],
  p_finalize  boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_window      constant interval := interval '1 hour';
  c_max_preview constant bigint := 2 * 1024 * 1024;
  v_result    jsonb;
  v_finalized boolean := false;
begin
  if (p_post_id is null) = (p_media_ids is null) then
    raise exception 'give a post or media ids, not both' using errcode = '22023';
  end if;

  if p_post_id is not null then
    perform 1 from public.posts
     where id = p_post_id and user_id = p_user_id and deleted_at is null
       for update;
    if not found then
      raise exception 'post not found' using errcode = 'PT404';
    end if;
  elsif (select count(*) from public.post_media m join public.posts p on p.id = m.post_id
          where m.id = any(p_media_ids) and p.user_id = p_user_id
            and p.deleted_at is null and m.deleted_at is null)
        < (select count(distinct x) from unnest(p_media_ids) x) then
    raise exception 'media not found' using errcode = 'PT404';
  end if;

  with pending as (
    select m.id, m.sequence, m.object_key, m.preview_key, m.mime_type, m.size_bytes, m.upload_signed_at
      from public.post_media m
      join public.posts p on p.id = m.post_id
     where p.user_id = p_user_id and p.deleted_at is null
       and m.deleted_at is null and m.uploaded_at is null
       and (m.post_id = p_post_id or m.id = any(p_media_ids))
  ), checked as (
    select pd.id, pd.sequence, pd.object_key, pd.preview_key,
      case
        when f.id is null or pv.id is null then 'not_uploaded'
        when greatest(f.created_at, pv.created_at) > pd.upload_signed_at + c_window then 'upload_expired'
        when coalesce((f.metadata ->> 'size')::bigint, -1) <> pd.size_bytes
          or lower(trim(split_part(coalesce(f.metadata ->> 'mimetype', ''), ';', 1))) <> pd.mime_type
          or lower(trim(split_part(coalesce(pv.metadata ->> 'mimetype', ''), ';', 1))) not in ('image/webp', 'image/jpeg')
          or coalesce((pv.metadata ->> 'size')::bigint, c_max_preview + 1) > c_max_preview then 'upload_mismatch'
      end as problem
      from pending pd
      left join storage.objects f  on f.bucket_id  = 'media' and f.name  = pd.object_key
      left join storage.objects pv on pv.bucket_id = 'media' and pv.name = pd.preview_key
  ), marked as (
    update public.post_media m
       set uploaded_at = now()
      from checked c
     where c.id = m.id and c.problem is null
    returning m.id, m.sequence
  )
  select jsonb_build_object(
    'confirmed', coalesce((select jsonb_agg(id order by sequence) from marked), '[]'::jsonb),
    'missing',   coalesce((select jsonb_agg(id order by sequence) from checked where problem = 'not_uploaded'), '[]'::jsonb),
    'rejected',  coalesce((select jsonb_agg(jsonb_build_object('id', id, 'reason', problem, 'object_key', object_key, 'preview_key', preview_key) order by sequence)
                             from checked where problem in ('upload_expired', 'upload_mismatch')), '[]'::jsonb)
  ) into v_result;

  if p_finalize and p_post_id is not null
     and v_result -> 'missing' = '[]'::jsonb and v_result -> 'rejected' = '[]'::jsonb then
    perform public.finalize_post(p_user_id, p_post_id);
    v_finalized := true;
  end if;

  return v_result || jsonb_build_object('finalized', v_finalized);
end;
$$;

revoke execute on function public.verify_media(uuid, uuid, uuid[], boolean) from public, anon, authenticated;
grant execute on function public.verify_media(uuid, uuid, uuid[], boolean) to service_role;
