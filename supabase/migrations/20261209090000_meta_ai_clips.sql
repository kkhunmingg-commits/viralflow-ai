-- 9 Dec 2026 (Lucky): Meta AI as a second clip maker, driven by the ViralFlow Chrome extension in the owner's own Chrome.
-- Meta AI has no account row: its clips keep flow_account_id null while GENERATING. Which maker is used (Google Flow,
-- Meta AI or both) lives in the owner's private state file (flow-farm-state/owner/<id>/clip-engine.json).
-- p_any: Meta AI only, so it also takes shots a drama reserved for one Google account.
-- Pictures (the AI girl's face, title carries p_picture_mark) stay with Google Flow's image mode.
create or replace function public.claim_meta_clip(p_owner uuid, p_any boolean, p_picture_mark text, p_lease_seconds integer default 1200)
returns setof public.flow_clips language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  select id into v_id from public.flow_clips
   where owner_id=p_owner and status='QUEUED'
     and (p_any or required_flow_account_id is null)
     and not (kind='PRESENTER_CLIP' and position(p_picture_mark in title) > 0)
   order by created_at, id limit 1 for update skip locked;
  if v_id is null then return; end if;
  return query update public.flow_clips set status='GENERATING', flow_account_id=null,
    lease_until=now()+make_interval(secs=>greatest(60,least(p_lease_seconds,3600))), updated_at=now()
   where id=v_id returning *;
end $$;
revoke all on function public.claim_meta_clip(uuid,boolean,text,integer) from public,anon,authenticated;
grant execute on function public.claim_meta_clip(uuid,boolean,text,integer) to service_role;
