-- Deleted comments stay in the thread. The row remains readable so replies keep their parent
-- and the client can show "This comment was deleted." in the same spot.
-- Deleting blanks the text, so nothing private stays readable.

alter table public.comments drop constraint comments_comment_len;
alter table public.comments add constraint comments_comment_len check (
  (deleted_at is not null and comment = '')
  or char_length(comment) between 1 and 2000
);

drop policy comments_select on public.comments;
create policy comments_select on public.comments
  for select to anon, authenticated
  using (exists (select 1 from public.posts p where p.id = comments.post_id));

create or replace function public.delete_comment(p_comment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.comments
     set deleted_at = now(), comment = ''
   where id = p_comment_id and user_id = (select auth.uid()) and deleted_at is null;
  if not found then
    raise exception 'comment not found' using errcode = 'PT404';
  end if;
end;
$$;
