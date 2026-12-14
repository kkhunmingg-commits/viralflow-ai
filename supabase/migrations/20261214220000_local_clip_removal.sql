-- 14 Dec (Lucky): clips live on the drive of the computer that made them. The cloud copy is only a short hop; the
-- computer deletes its own copy once the clip is posted or deleted in ViralFlow, and reports it here.
alter table public.flow_clips add column if not exists local_removed_at timestamptz;
create index if not exists flow_clips_local_cleanup on public.flow_clips(owner_id) where local_path is not null and local_removed_at is null;
