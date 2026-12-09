-- 9 Dec 2026 (Lucky): Affiliate ออโต้. Google Flow clips are 1–5 takes of 8 s (8–40 s); Meta AI clips are 1–6 takes of
-- 10 s (10–60 s). Allow the Meta AI lengths besides the Google ones.
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.product_link_clips'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%length_seconds%' loop
    execute format('alter table public.product_link_clips drop constraint %I', c);
  end loop;
end $$;
alter table public.product_link_clips add constraint product_link_clips_length_seconds_check
  check(length_seconds in (8,10,16,20,24,30,32,40,50,60));

-- 9 Dec 2026 (Lucky: keep clips where storage can never fill up or cost money): the clip library lives on the owner's
-- computer (D:\ViralFlowAI\clip-library). The PC worker saves each finished product clip there and says so; the cloud
-- copy is removed once the clip is posted (or a week after it was saved on the computer).
alter table public.flow_clips
  add column if not exists local_path text check (local_path is null or length(local_path) <= 400),
  add column if not exists local_saved_at timestamptz;
create index if not exists flow_clips_owner_local_pending_idx
  on public.flow_clips (owner_id, created_at) where kind = 'PRODUCT_CLIP' and local_saved_at is null and storage_path is not null;

-- The whole project's file storage in bytes (Supabase Free: 1 GB), so ViralFlow can stop queueing clips before it fills.
create or replace function public.storage_used_bytes()
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum((metadata->>'size')::bigint), 0)::bigint from storage.objects
$$;
revoke all on function public.storage_used_bytes() from public, anon, authenticated;
grant execute on function public.storage_used_bytes() to service_role;
