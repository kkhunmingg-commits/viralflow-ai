-- 14 Dec (Lucky): clips live on the drive of the computer that made them. The cloud copy is only a short hop; the
-- computer deletes its own copy once the clip is posted or deleted in ViralFlow, and reports it here.
alter table public.flow_clips add column if not exists local_removed_at timestamptz;
create index if not exists flow_clips_local_cleanup on public.flow_clips(owner_id) where local_path is not null and local_removed_at is null;

-- A READY clip may live only on the computer now (no cloud file).
alter table public.flow_clips drop constraint if exists flow_clips_check2;
alter table public.flow_clips add constraint flow_clips_check2 check (status <> all (array['READY','SCHEDULED']) or video_sha256 is not null and (
  (storage_path is not null and file_deleted_at is null) or (local_saved_at is not null and local_removed_at is null)));
