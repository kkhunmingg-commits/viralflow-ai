import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

/**
 * 9 Dec (Lucky: "the clip library must never fill the server or cost money; keep it somewhere safe"): finished product
 * clips are kept on the owner's computer, D:\ViralFlowAI\clip-library. The PC worker asks here (every 10 minutes) for
 * clips it has not saved yet, downloads each, checks its SHA-256 and reports where it is. The cloud copy only stays
 * while the clip still has to be posted (Chrome extension / phone share): it is removed once the clip is posted or
 * rejected, or a week after the computer saved it.
 * Supabase Free has 1 GB of file storage; ViralFlow stops queueing new clips above CLOUD_STOP_BYTES.
 */
const BUCKET = "video-assets";
export const CLOUD_LIMIT_BYTES = 1_000_000_000;
export const CLOUD_STOP_BYTES = 800_000_000;
const KEEP_AFTER_LOCAL_MS = 7 * 24 * 3600_000;
const DONE_STATUSES = ["PUBLISHED", "REJECTED"];

export const savedLocallySchema = z.object({
  clipId: z.uuid(),
  path: z.string().trim().min(3).max(400),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

const safeName = (text: string) => text.normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "clip";
const bangkokDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });

/** Finished product clips the computer has not saved yet (at most 3 per call), with a 30-minute download link. */
export async function pendingLocalClips(admin: SupabaseClient, owner: string) {
  const rows = (await admin.from("flow_clips").select("id,batch_id,title,caption,storage_path,video_sha256,video_bytes,ready_at,created_at")
    .eq("owner_id", owner).eq("kind", "PRODUCT_CLIP").eq("status", "READY").is("local_saved_at", null).not("storage_path", "is", null)
    .order("created_at", { ascending: true }).limit(3)).data as Array<{ id: string; batch_id: string | null; title: string; caption: string | null;
      storage_path: string; video_sha256: string; video_bytes: number | null; ready_at: string | null; created_at: string }> | null;
  const out = [];
  for (const row of rows ?? []) {
    const signed = await admin.storage.from(BUCKET).createSignedUrl(row.storage_path, 1800);
    if (signed.error || !signed.data) continue;
    const day = bangkokDay(row.ready_at ?? row.created_at);
    out.push({ clipId: row.id, url: signed.data.signedUrl, sha256: row.video_sha256, bytes: row.video_bytes,
      fileName: `${day} ${safeName(row.title)} ${row.id.slice(0, 8)}.mp4`, folder: day.slice(0, 7), caption: row.caption ?? "" });
  }
  return out;
}

export async function markSavedLocally(admin: SupabaseClient, owner: string, input: z.infer<typeof savedLocallySchema>, now = new Date()) {
  const clip = (await admin.from("flow_clips").select("id,video_sha256").eq("owner_id", owner).eq("id", input.clipId).eq("kind", "PRODUCT_CLIP").maybeSingle()).data as
    { id: string; video_sha256: string | null } | null;
  if (!clip) throw new Error("PRODUCT_CLIP_NOT_FOUND");
  if (clip.video_sha256 && clip.video_sha256 !== input.sha256) throw new Error("CHECKSUM_MISMATCH");
  await admin.from("flow_clips").update({ local_path: input.path, local_saved_at: now.toISOString(), updated_at: now.toISOString() }).eq("owner_id", owner).eq("id", input.clipId);
  return { ok: true };
}

/**
 * Removes cloud copies the owner no longer needs: clips saved on the computer whose product clip was posted or rejected,
 * or that were saved on the computer more than a week ago. Returns how many files went.
 */
export async function freeCloudCopies(admin: SupabaseClient, owner: string, now = new Date()) {
  const saved = (await admin.from("flow_clips").select("id,batch_id,storage_path,local_saved_at").eq("owner_id", owner).eq("kind", "PRODUCT_CLIP")
    .eq("status", "READY").not("local_saved_at", "is", null).not("storage_path", "is", null).limit(50)).data as
    Array<{ id: string; batch_id: string | null; storage_path: string; local_saved_at: string }> | null;
  if (!saved?.length) return 0;
  const jobIds = [...new Set(saved.map(s => s.batch_id).filter((v): v is string => !!v))];
  const jobs = jobIds.length ? ((await admin.from("product_link_clips").select("id,status,final_clip_id").eq("owner_id", owner).in("id", jobIds)).data as
    Array<{ id: string; status: string; final_clip_id: string | null }> | null) ?? [] : [];
  const statusOf = new Map(jobs.map(j => [j.final_clip_id, j.status]));
  // A clip being posted right now keeps its file until the post is done.
  const gone = saved.filter(s => statusOf.get(s.id) !== "PUBLISHING"
    && (DONE_STATUSES.includes(statusOf.get(s.id) ?? "") || now.getTime() - Date.parse(s.local_saved_at) > KEEP_AFTER_LOCAL_MS));
  if (!gone.length) return 0;
  await admin.storage.from(BUCKET).remove(gone.map(g => g.storage_path)).catch(() => {});
  const at = now.toISOString();
  await admin.from("flow_clips").update({ status: "DISCARDED", file_deleted_at: at, updated_at: at }).eq("owner_id", owner).in("id", gone.map(g => g.id)).eq("status", "READY");
  return gone.length;
}

/** The whole project's file storage in bytes (all buckets), or null when the database cannot say. */
export async function storageUsedBytes(admin: SupabaseClient) {
  const result = await admin.rpc("storage_used_bytes");
  return result.error ? null : Number(result.data ?? 0);
}
