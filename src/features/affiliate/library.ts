import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

/**
 * 9 Dec (Lucky: "the clip library must never fill the server or cost money; keep it somewhere safe"): finished product
 * clips are kept on the owner's computer, D:\ViralFlowAI\clip-library. The PC worker asks here (every 10 minutes) for
 * clips it has not saved yet, downloads each, checks its SHA-256 and reports where it is. The cloud copy goes once the
 * clip is posted / rejected, or as soon as the computer has it when the cloud is 90 % full (see freeCloudCopies); the
 * computer deletes its copy once the clip is posted or deleted.
 * Supabase Free has 1 GB of file storage: from 90 % clips live on the computer only; above 97 % no new clips start.
 */
const BUCKET = "video-assets";
export const CLOUD_LIMIT_BYTES = 1_000_000_000;
/** 15 Dec (Lucky): clips stay on the cloud as before; from 90 % full, a clip the computer has saved leaves the cloud. */
export const CLOUD_LOCAL_BYTES = 900_000_000;
/** Last guard: no new clips at all (the takes still pass through the cloud). */
export const CLOUD_STOP_BYTES = 970_000_000;
const KEEP_AFTER_LOCAL_MS = 7 * 24 * 3600_000;
const DONE_STATUSES = ["PUBLISHED", "REJECTED"];

export const savedLocallySchema = z.object({
  clipId: z.uuid(),
  path: z.string().trim().min(3).max(400),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

/** 20 Dec: the name a clip gets in the computer's clip library (also used when the computer cut the clip itself). */
export const localClipFile = (id: string, title: string, at: string) => { const day = bangkokDay(at); return { fileName: `${day} ${safeName(title)} ${id.slice(0, 8)}.mp4`, folder: day.slice(0, 7) }; };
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
    // 31 Dec: the computer downloads it once: counted in the cycle's video total (never refused, the copy must reach the computer).
    const { spendVideoEgress } = await import("@/features/flow-farm/egress-budget");
    await spendVideoEgress(admin, Number(row.video_bytes || 0), false).catch(() => true);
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
 * 15 Dec (Lucky: "keep clips on the server as before, but from 90 % switch to the computer"): a finished clip's cloud
 * copy stays until it is posted or rejected (or a week after the computer saved it), as before 14 Dec. Once the cloud
 * is 90 % full, every clip the computer has saved leaves the cloud at once and plays from that computer. Never while
 * it is being posted; the clip stays READY either way. The takes a finished clip was cut from go too.
 */
export async function freeCloudCopies(admin: SupabaseClient, owner: string, now = new Date()) {
  const used = await storageUsedBytes(admin).catch(() => null);
  const nearlyFull = used !== null && used >= CLOUD_LOCAL_BYTES;
  const at = now.toISOString();
  let gone = 0;
  const saved = (await admin.from("flow_clips").select("id,batch_id,storage_path,local_saved_at").eq("owner_id", owner).eq("kind", "PRODUCT_CLIP")
    .eq("status", "READY").not("local_saved_at", "is", null).not("storage_path", "is", null).limit(50)).data as
    Array<{ id: string; batch_id: string | null; storage_path: string; local_saved_at: string | null }> | null;
  if (saved?.length) {
    const jobIds = [...new Set(saved.map(s => s.batch_id).filter((v): v is string => !!v))];
    const jobs = jobIds.length ? ((await admin.from("product_link_clips").select("id,status,final_clip_id").eq("owner_id", owner).in("id", jobIds)).data as
      Array<{ id: string; status: string; final_clip_id: string | null }> | null) ?? [] : [];
    const statusOf = new Map(jobs.map(j => [j.final_clip_id, j.status]));
    // A clip being posted right now keeps its cloud file until the post is done.
    const drop = saved.filter(s => statusOf.get(s.id) !== "PUBLISHING" && (nearlyFull || DONE_STATUSES.includes(statusOf.get(s.id) ?? "")
      || (s.local_saved_at && now.getTime() - Date.parse(s.local_saved_at) > KEEP_AFTER_LOCAL_MS)));
    if (drop.length) {
      // The row is changed first: a file is only removed once the database knows the clip lives on the computer.
      const moved = ((await admin.from("flow_clips").update({ storage_path: null, file_deleted_at: at, updated_at: at }).eq("owner_id", owner)
        .in("id", drop.map(g => g.id)).eq("status", "READY").not("local_saved_at", "is", null).select("id")).data ?? []) as Array<{ id: string }>;
      const ids = new Set(moved.map(r => r.id)), files = drop.filter(g => ids.has(g.id)).map(g => g.storage_path);
      if (files.length) await admin.storage.from(BUCKET).remove(files).catch(() => {});
      gone += files.length;
    }
  }
  // Takes of a clip that was cut already (a failed cut keeps them, so it can be cut again).
  const shots = (await admin.from("flow_clips").select("id,batch_id,storage_path").eq("owner_id", owner).eq("kind", "PRODUCT_SHOT")
    .eq("status", "READY").not("storage_path", "is", null).limit(60)).data as Array<{ id: string; batch_id: string | null; storage_path: string }> | null;
  if (shots?.length) {
    const jobIds = [...new Set(shots.map(s => s.batch_id).filter((v): v is string => !!v))];
    const cut = new Set((jobIds.length ? ((await admin.from("product_link_clips").select("id,status,final_clip_id").eq("owner_id", owner).in("id", jobIds)).data as
      Array<{ id: string; status: string; final_clip_id: string | null }> | null) ?? [] : []).filter(j => j.final_clip_id && j.status !== "ASSEMBLING").map(j => j.id));
    const drop = shots.filter(s => s.batch_id && cut.has(s.batch_id));
    if (drop.length) {
      await admin.storage.from(BUCKET).remove(drop.map(g => g.storage_path)).catch(() => {});
      await admin.from("flow_clips").update({ status: "DISCARDED", storage_path: null, file_deleted_at: at, updated_at: at }).eq("owner_id", owner).in("id", drop.map(g => g.id)).eq("status", "READY");
      gone += drop.length;
    }
  }
  return gone;
}

/**
 * 14 Dec (Lucky): the computer deletes its own copy once a clip is posted, or deleted / rejected in ViralFlow (the
 * clip's card is gone or its file was thrown away). At most 20 per call, with the path the computer reported.
 */
export async function pendingLocalRemovals(admin: SupabaseClient, owner: string) {
  const rows = (await admin.from("flow_clips").select("id,batch_id,status,local_path").eq("owner_id", owner).eq("kind", "PRODUCT_CLIP")
    .not("local_path", "is", null).not("local_saved_at", "is", null).is("local_removed_at", null).order("local_saved_at", { ascending: true }).limit(60)).data as
    Array<{ id: string; batch_id: string | null; status: string; local_path: string }> | null;
  if (!rows?.length) return [];
  const jobIds = [...new Set(rows.map(r => r.batch_id).filter((v): v is string => !!v))];
  const jobs = jobIds.length ? ((await admin.from("product_link_clips").select("id,status,final_clip_id").eq("owner_id", owner).in("id", jobIds)).data as
    Array<{ id: string; status: string; final_clip_id: string | null }> | null) ?? [] : [];
  const jobOf = new Map(jobs.map(j => [j.id, j]));
  return rows.filter(r => {
    if (r.status === "DISCARDED" || r.status === "POSTED") return true;
    const job = r.batch_id ? jobOf.get(r.batch_id) : undefined;
    // The clip's card was deleted, or it was cut again (this file is an old cut), or it was posted.
    return !job || job.final_clip_id !== r.id || job.status === "PUBLISHED";
  }).slice(0, 20).map(r => ({ clipId: r.id, path: r.local_path }));
}

export const removedLocallySchema = z.object({ clipId: z.uuid() });
export async function markRemovedLocally(admin: SupabaseClient, owner: string, input: z.infer<typeof removedLocallySchema>, now = new Date()) {
  await admin.from("flow_clips").update({ local_removed_at: now.toISOString(), updated_at: now.toISOString() }).eq("owner_id", owner).eq("id", input.clipId).eq("kind", "PRODUCT_CLIP");
  return { ok: true };
}

/** The whole project's file storage in bytes (all buckets), or null when the database cannot say. */
export async function storageUsedBytes(admin: SupabaseClient) {
  const result = await admin.rpc("storage_used_bytes");
  return result.error ? null : Number(result.data ?? 0);
}
